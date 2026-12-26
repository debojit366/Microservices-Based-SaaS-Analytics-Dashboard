import { logger } from './logger.js';
import amqp from 'amqplib';

let publisher;
let pendingConnection;

export function connectEventPublisher() {
  if (publisher) return Promise.resolve(publisher);
  // Concurrent requests share the same connection attempt after startup or a disconnect.
  pendingConnection ??= openPublisher().finally(() => { pendingConnection = undefined; });
  return pendingConnection;
}

// Open a confirm channel and declare the durable queue before accepting event publishes.
async function openPublisher() {
  const connection = await amqp.connect(process.env.RABBITMQ_URL || 'amqp://localhost:5672');
  connection.on('error', (error) => logger.error({ err: error }, 'RabbitMQ connection failed'));

  try {
    const channel = await connection.createConfirmChannel();
    channel.on('error', (error) => logger.error({ err: error }, 'RabbitMQ publisher failed'));
    channel.on('close', () => {
      if (publisher === channel) publisher = undefined;
      void connection.close().catch(() => {});
    });
    await channel.assertQueue(process.env.QUEUE_NAME || 'analytics_events', { durable: true });
    publisher = channel;
    return channel;
  } catch (error) {
    await connection.close().catch(() => {});
    throw error;
  }
}

export async function publishEvent(event, requestId, serverReceivedAt) {
  const channel = await connectEventPublisher();
  const queue = process.env.QUEUE_NAME || 'analytics_events';
  // The confirm callback tells us whether RabbitMQ accepted the publish.
  await new Promise((resolve, reject) => {
    channel.sendToQueue(queue, Buffer.from(JSON.stringify(event)), {
      persistent: true,
      contentType: 'application/json',
      messageId: event.eventId,
      correlationId: requestId,
      headers: { 'x-server-received-at': serverReceivedAt.toISOString() },
    }, (error) => error ? reject(error) : resolve());
  });
}
