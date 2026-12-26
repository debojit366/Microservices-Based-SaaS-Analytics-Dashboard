import { logger } from '../config/logger.js';
import { createHash } from 'node:crypto';
import amqp from 'amqplib';
import { persistEvent } from '../services/eventPersistenceService.js';

import { recordPersistenceOutcome, writeTrace } from '../config/eventTrace.js';
import { countProcessingOutcome } from '../config/processingMetrics.js';

const MAX_RETRIES = 3;
const RETRY_DELAY_MS = 5_000;

// Validate the broker payload and separate the account, event identity, visitor identity, and timestamp from metadata.
function parseEvent(message) {
  const { eventType, userId, eventId, visitorId, timestamp, ...metadata } =
    JSON.parse(message.content.toString());
  const createdAt = timestamp ? new Date(timestamp) : new Date(0);
  const type = typeof eventType === 'string' ? eventType.trim() : '';
  const validId = (value) => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9_:-]{0,127}$/.test(value);

  if (!type || type.length > 128 || /[.$\0]/.test(type)
    || ['__proto__', 'prototype', 'constructor'].includes(type)
    || !/^[a-f0-9]{24}$/i.test(userId) || !Number.isFinite(createdAt.valueOf())
    || (eventId !== undefined && !validId(eventId))
    || (visitorId !== undefined && !validId(visitorId))) {
    throw new Error('Invalid event payload');
  }

  // Messages queued before event IDs were introduced still need a stable key on retry.
  const legacyId = () => 'legacy:' + createHash('sha256').update(message.content).digest('hex');
  return { userId, eventId: eventId ?? legacyId(), visitorId, eventType: type, createdAt, metadata };
}

// Publish the original message to another queue and wait for RabbitMQ to confirm it.
function forwardMessage(channel, queue, message, headers) {
  return new Promise((resolve, reject) => {
    channel.sendToQueue(queue, message.content, {
      persistent: true,
      contentType: message.properties.contentType,
      messageId: message.properties.messageId,
      correlationId: message.properties.correlationId,
      headers,
    }, (error) => error ? reject(error) : resolve());
  });
}

// Declare the main, retry, and dead-letter queues, then consume until the connection closes.
export async function startEventConsumer() {
  const queue = process.env.QUEUE_NAME || 'analytics_events';
  const retryQueue = `${queue}.retry`;
  const deadLetterQueue = `${queue}.dead-letter`;
  const connection = await amqp.connect(process.env.RABBITMQ_URL || 'amqp://localhost:5672');
  connection.on('error', (error) => logger.error({ err: error }, 'RabbitMQ connection failed'));

  const closed = new Promise((resolve) => connection.once('close', resolve));
  try {
    const channel = await connection.createConfirmChannel();
    channel.once('close', () => { void connection.close().catch(() => {}); });
    channel.on('error', (error) => logger.error({ err: error }, 'RabbitMQ consumer failed'));
    await channel.assertQueue(queue, { durable: true });
    // Failed deliveries wait here for five seconds, then RabbitMQ routes them back to the main queue.
    await channel.assertQueue(retryQueue, {
      durable: true,
      messageTtl: RETRY_DELAY_MS,
      deadLetterExchange: '',
      deadLetterRoutingKey: queue,
    });
    await channel.assertQueue(deadLetterQueue, { durable: true });
    await channel.prefetch(20);
    await channel.consume(queue, (message) => {
      if (!message) {
        void connection.close().catch(() => {});
        return;
      }
      void processMessage(message).catch((error) => {
        logger.error({ err: error, requestId: message.properties.correlationId }, 'Event delivery interrupted');
        // Unacknowledged deliveries return to the queue after the connection closes.
        void connection.close().catch(() => {});
      });
    });

    async function processMessage(message) {
      const headers = message.properties.headers ?? {};
      const retryCount = Number.isInteger(headers['x-retry-count']) ? headers['x-retry-count'] : 0;
      const requestId = message.properties.correlationId;
      const startedAt = new Date();
      const attempt = retryCount + 1;
      let event;
      try {
        event = parseEvent(message);
      } catch {
        // Malformed payloads will fail again, so send them straight to the dead-letter queue.
        await forwardMessage(channel, deadLetterQueue, message, {
          ...headers, 'x-failure-reason': 'invalid-event',
        });
        await writeTrace(requestId, { $set: { workerStatus: 'dead_lettered' }, $push: {
          attempts: { $each: [{ attempt, startedAt, finishedAt: new Date(), status: 'dead_lettered', reason: 'invalid-event' }], $slice: -20 },
        } });
        logger.warn({ requestId }, 'Invalid event sent to dead-letter queue');
        channel.ack(message);
        return;
      }

      await writeTrace(requestId, { $set: { workerStatus: 'processing', processingStartedAt: startedAt } });
      const persistenceStarted = performance.now();
      let outcome;
      try {
        outcome = await persistEvent(event);
      } catch (error) {
        // Confirm the copy reached the retry or dead-letter queue before acknowledging the original.
        const processingMs = Math.round(performance.now() - persistenceStarted);
        const exhausted = retryCount >= MAX_RETRIES;
        await forwardMessage(channel, exhausted ? deadLetterQueue : retryQueue, message, {
          ...headers,
          'x-retry-count': exhausted ? retryCount : retryCount + 1,
          'x-failure-reason': 'persistence-error',
        });
        const outcomeCount = exhausted ? undefined : countProcessingOutcome('retry');
        const status = exhausted ? 'dead_lettered' : 'retrying';
        await writeTrace(requestId, { $set: { workerStatus: status }, $push: {
          attempts: { $each: [{ attempt, startedAt, finishedAt: new Date(), processingMs, status, reason: 'persistence-error' }], $slice: -20 },
        } });
        const context = { err: error, requestId, userId: event.userId, eventId: event.eventId, retryCount };
        if (exhausted) logger.error(context, 'Event sent to dead-letter queue');
        else logger.warn({ ...context, status: 'retry', outcomeCount }, 'Event scheduled for retry');
        channel.ack(message);
        return;
      }

      const outcomeCount = countProcessingOutcome(outcome);
      await recordPersistenceOutcome(requestId, {
        attempt, startedAt, finishedAt: new Date(),
        processingMs: Math.round(performance.now() - persistenceStarted), status: outcome,
      });
      logger.debug(
        { requestId, userId: event.userId, eventId: event.eventId, status: outcome, outcomeCount },
        outcome === 'duplicate' ? 'Duplicate event skipped' : 'Event processed',
      );
      channel.ack(message);
    }

    logger.info({ queue }, 'Consuming events');
    await closed;
  } finally {
    await connection.close().catch(() => {});
  }
}
