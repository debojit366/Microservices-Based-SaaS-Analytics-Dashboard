import 'dotenv/config';
import { createHash, randomUUID } from 'node:crypto';
import { parseArgs } from 'node:util';
import amqp from 'amqplib';

function describeMessage(message) {
  let event;
  try {
    event = JSON.parse(message.content.toString());
  } catch {
    // The failure headers remain available even when the event body cannot be parsed.
  }

  const headers = message.properties.headers ?? {};
  return {
    userId: event?.userId ?? null,
    eventId: event?.eventId ?? (event?.userId
      ? 'legacy:' + createHash('sha256').update(message.content).digest('hex')
      : message.properties.messageId ?? null),
    eventType: event?.eventType ?? null,
    timestamp: event?.timestamp ?? null,
    reason: headers['x-failure-reason'] ?? 'unknown',
    retries: headers['x-retry-count'] ?? 0,
  };
}

async function replayMessage(channel, queue, message, replayId) {
  // This channel has one publish in flight. An unroutable mandatory message is
  // returned before the publish confirm, so check both before removing the original.
  let returned = false;
  const serverReceivedAt = message.properties.headers?.['x-server-received-at'];
  const markReturned = () => { returned = true; };
  channel.once('return', markReturned);
  try {
    await new Promise((resolve, reject) => {
      channel.sendToQueue(queue, message.content, {
        mandatory: true,
        persistent: true,
        contentType: message.properties.contentType,
        messageId: message.properties.messageId,
        correlationId: message.properties.correlationId,
        headers: {
          'x-retry-count': 0,
          'x-replay-id': replayId,
          ...(serverReceivedAt && { 'x-server-received-at': serverReceivedAt }),
        },
      }, (error) => error ? reject(error) : resolve());
    });
    if (returned) throw new Error(`RabbitMQ could not route the replay to ${queue}`);

    channel.ack(message);
    // Wait for a broker round trip before reporting that the original was acknowledged.
    await channel.checkQueue(queue);
  } finally {
    channel.removeListener('return', markReturned);
  }
}

async function main() {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      limit: { type: 'string', default: '25' },
      'user-id': { type: 'string' },
      'event-id': { type: 'string' },
    },
  });
  const [command] = positionals;
  const userId = values['user-id']?.toLowerCase();
  const eventId = values['event-id'];
  const limit = Number(values.limit);

  if (positionals.length !== 1 || !['inspect', 'replay'].includes(command)
    || (command === 'replay' && (!/^[a-f0-9]{24}$/.test(userId ?? '') || !eventId))) {
    throw new Error('Use inspect [--limit N] or replay --user-id ACCOUNT_ID --event-id EVENT_ID [--limit N]');
  }
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 1000) {
    throw new Error('--limit must be an integer between 1 and 1000');
  }

  const queue = process.env.QUEUE_NAME || 'analytics_events';
  const deadLetterQueue = `${queue}.dead-letter`;
  const connection = await amqp.connect(process.env.RABBITMQ_URL || 'amqp://localhost:5672', { timeout: 5000 });
  connection.on('error', (error) => console.error('RabbitMQ connection:', error.message));
  try {
    const channel = await connection.createConfirmChannel();
    channel.on('error', (error) => console.error('RabbitMQ channel:', error.message));
    const results = [];

    // Scan a bounded batch without acknowledging it. Closing the connection
    // requeues everything except a message whose replay was confirmed.
    for (let index = 0; index < limit; index++) {
      const message = await channel.get(deadLetterQueue, { noAck: false });
      if (!message) break;
      const details = describeMessage(message);

      if (command === 'inspect') {
        results.push(details);
        continue;
      }
      if (typeof details.userId !== 'string' || details.userId.toLowerCase() !== userId || details.eventId !== eventId) {
        continue;
      }
      if (details.reason !== 'persistence-error') {
        throw new Error(`Event ${eventId} is marked ${details.reason}. Only persistence failures can be replayed by this command.`);
      }

      const replayId = randomUUID();
      await replayMessage(channel, queue, message, replayId);
      console.log(`Requeued event ${eventId} for account ${userId} to ${queue} with replay ID ${replayId}.`);
      return;
    }

    if (command === 'replay') {
      throw new Error(`Event ${eventId} for account ${userId} was not found within the first ${limit} messages.`);
    }
    console.table(results);
  } finally {
    await connection.close().catch(() => {});
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
