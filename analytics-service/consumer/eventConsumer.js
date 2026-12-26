import { logger } from '../config/logger.js';
import { createHash } from 'node:crypto';
import amqp from 'amqplib';
import { persistEvent } from '../services/eventPersistenceService.js';

import { recordEventOutcome, recordProcessingAttempt, recordProcessingStarted } from '../config/eventTrace.js';
import { countProcessingOutcome, observeCommitLatency } from '../config/processingMetrics.js';

const MAX_RETRIES = 3;
const RETRY_DELAY_MS = 5_000;
const validId = (value) => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9_:-]{0,127}$/.test(value);

// Validate the broker payload and separate the account, event identity, visitor identity, and timestamp from metadata.
function readIdentity(payload, content) {
  const { userId, eventId } = payload;
  if (typeof userId !== 'string' || !/^[a-f0-9]{24}$/i.test(userId)
    || (eventId !== undefined && !validId(eventId))) throw new Error('Invalid event identity');
  return { userId, eventId: eventId ?? 'legacy:' + createHash('sha256').update(content).digest('hex') };
}

function parseEvent(payload, identity) {
  const { eventType, userId, eventId, visitorId, timestamp, ...metadata } =
    payload;
  const createdAt = timestamp ? new Date(timestamp) : new Date(0);
  const type = typeof eventType === 'string' ? eventType.trim() : '';

  if (!type || type.length > 128 || /[.$\0]/.test(type)
    || ['__proto__', 'prototype', 'constructor'].includes(type)
    || !Number.isFinite(createdAt.valueOf())
    || (visitorId !== undefined && !validId(visitorId))) {
    throw new Error('Invalid event payload');
  }

  return { ...identity, visitorId, eventType: type, createdAt, metadata };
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
      const replayId = validId(headers['x-replay-id']) ? headers['x-replay-id'] : undefined;
      const startedAt = new Date();
      const attempt = retryCount + 1;
      const attemptKey = `${replayId ?? requestId ?? startedAt.toISOString()}:${attempt}`;
      const replayFields = replayId ? { replayId } : {};
      let identity;
      let event;
      try {
        const payload = JSON.parse(message.content.toString());
        identity = readIdentity(payload, message.content);
        event = parseEvent(payload, identity);
      } catch {
        // Malformed payloads will fail again, so send them straight to the dead-letter queue.
        await forwardMessage(channel, deadLetterQueue, message, {
          ...headers, 'x-failure-reason': 'invalid-event',
        });
        const finishedAt = new Date();
        if (identity) {
          await recordEventOutcome(identity, 'dead_lettered', attemptKey, finishedAt, { reason: 'invalid-event' });
          if (replayId) await recordEventOutcome(identity, 'replay', replayId, finishedAt, { replayId, outcome: 'failed' });
        }
        await recordProcessingAttempt(requestId, {
          ...replayFields, ...(replayId && { replayOutcome: 'failed' }),
          attempt, startedAt, finishedAt, status: 'dead_lettered', reason: 'invalid-event',
        });
        logger.warn({ requestId, ...replayFields }, 'Invalid event sent to dead-letter queue');
        channel.ack(message);
        return;
      }

      await recordProcessingStarted(requestId, startedAt);
      const persistenceStarted = performance.now();
      let outcome;
      try {
        outcome = await persistEvent(event, replayId);
      } catch (error) {
        // Confirm the copy reached the retry or dead-letter queue before acknowledging the original.
        const processingMs = Math.round(performance.now() - persistenceStarted);
        const failedAt = new Date();
        const exhausted = retryCount >= MAX_RETRIES;
        await forwardMessage(channel, exhausted ? deadLetterQueue : retryQueue, message, {
          ...headers,
          'x-retry-count': exhausted ? retryCount : retryCount + 1,
          'x-failure-reason': 'persistence-error',
        });
        const outcomeCount = exhausted ? undefined : countProcessingOutcome('retry');
        const status = exhausted ? 'dead_lettered' : 'retrying';
        await recordEventOutcome(event, status, attemptKey, failedAt, replayFields);
        if (replayId && exhausted) {
          await recordEventOutcome(event, 'replay', replayId, failedAt, { replayId, outcome: 'failed' });
        }
        await recordProcessingAttempt(requestId, {
          ...replayFields, ...(replayId && exhausted && { replayOutcome: 'failed' }),
          attempt, startedAt, finishedAt: new Date(), processingMs, status, reason: 'persistence-error',
        });
        const context = { err: error, requestId, userId: event.userId, eventId: event.eventId, retryCount, ...replayFields };
        if (exhausted) logger.error(context, 'Event sent to dead-letter queue');
        else logger.warn({ ...context, status: 'retry', outcomeCount }, 'Event scheduled for retry');
        channel.ack(message);
        return;
      }

      const finishedAt = new Date();
      const outcomeCount = countProcessingOutcome(outcome);
      if (outcome === 'stored') observeCommitLatency(headers['x-server-received-at'], finishedAt);
      if (replayId && outcome === 'duplicate') {
        await recordEventOutcome(event, 'replay', replayId, finishedAt, { replayId, outcome });
      }
      await recordProcessingAttempt(requestId, {
        ...replayFields, ...(replayId && { replayOutcome: outcome }),
        attempt, startedAt, finishedAt,
        processingMs: Math.round(performance.now() - persistenceStarted), status: outcome,
      });
      logger.debug(
        { requestId, userId: event.userId, eventId: event.eventId, status: outcome, outcomeCount, ...replayFields },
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
