import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import amqp from 'amqplib';
import { logger } from '../config/logger.js';
import { startMetricsServer } from '../config/processingMetrics.js';
import { startEventConsumer } from '../consumer/eventConsumer.js';
import Event from '../models/Event.js';

test('each worker delivery increments and logs only its own outcome', { timeout: 5_000 }, async (t) => {
  const server = await startMetricsServer(0);
  t.after(() => server.close());

  const channel = new EventEmitter();
  const connection = new EventEmitter();
  connection.createConfirmChannel = async () => channel;
  connection.close = async () => connection.emit('close');
  t.mock.method(amqp, 'connect', async () => connection);
  t.mock.method(Event.db, 'transaction', async () => {});
  const updateOne = t.mock.fn(async () => {});
  t.mock.method(Event.db, 'collection', () => ({ updateOne }));
  const debug = t.mock.method(logger, 'debug');
  const warn = t.mock.method(logger, 'warn');
  const error = t.mock.method(logger, 'error');

  const acknowledged = new EventEmitter();
  const { promise: ready, resolve: consume } = Promise.withResolvers();
  channel.assertQueue = t.mock.fn();
  channel.prefetch = () => {};
  channel.consume = (_queue, callback) => consume(callback);
  channel.ack = (message) => acknowledged.emit('ack', message);
  channel.sendToQueue = t.mock.fn((_queue, _content, _properties, confirm) => confirm());

  const consumer = startEventConsumer();
  t.after(async () => {
    await connection.close();
    await consumer;
  });
  const deliver = await ready;
  const retryMessage = { userId: '000000000000000000000001', eventId: 'event-1', eventType: 'page_view' };
  const transientError = new Error('Write failed');

  async function processDelivery(headers = {}, content = JSON.stringify(retryMessage)) {
    const message = { content: Buffer.from(content), properties: { headers } };
    const ack = new Promise((resolve) => acknowledged.once('ack', resolve));
    deliver(message);
    assert.equal(await ack, message);
  }

  async function checkMetrics(expected, latencyCount = 0) {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/metrics`);
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type'), /^text\/plain; version=0\.0\.4/);
    const metrics = await response.text();
    assert.match(metrics, /^# TYPE analytics_processing_events_total counter$/m);
    const samples = [...metrics.matchAll(/^analytics_processing_events_total\{outcome="(\w+)"\} (\d+)$/gm)];
    assert.deepEqual(Object.fromEntries(samples.map(([, key, value]) => [key, Number(value)])), expected);
    assert.match(metrics, new RegExp(`^analytics_event_processing_latency_seconds_count ${latencyCount}$`, 'm'));
  }

  function checkLog(log, status, outcomeCount) {
    const [context] = log.mock.calls.at(-1).arguments;
    assert.equal(context.eventId, retryMessage.eventId);
    assert.equal(context.status, status);
    assert.equal(context.outcomeCount, outcomeCount);
  }

  await checkMetrics({ stored: 0, duplicate: 0, retry: 0 });

  Event.db.transaction.mock.mockImplementationOnce(async () => { throw transientError; });
  const serverReceivedAt = new Date(Date.now() - 1000).toISOString();
  await processDelivery({ 'x-server-received-at': serverReceivedAt });
  const [retryQueue, , { headers: retryHeaders }] = channel.sendToQueue.mock.calls[0].arguments;
  assert.match(retryQueue, /\.retry$/);
  assert.equal(retryHeaders['x-retry-count'], 1);
  assert.equal(retryHeaders['x-server-received-at'], serverReceivedAt);
  await checkMetrics({ stored: 0, duplicate: 0, retry: 1 });
  checkLog(warn, 'retry', 1);
  const [retryFilter] = updateOne.mock.calls[0].arguments;
  assert.equal(retryFilter._id.kind, 'retrying');
  assert.equal(retryFilter._id.userId, retryMessage.userId);
  assert.equal(retryFilter._id.eventId, retryMessage.eventId);

  await processDelivery(retryHeaders);
  await checkMetrics({ stored: 1, duplicate: 0, retry: 1 }, 1);
  checkLog(debug, 'stored', 1);

  const duplicateError = Object.assign(new Error('Duplicate key'), {
    code: 11000, keyPattern: { userId: 1, eventId: 1 },
  });
  Event.db.transaction.mock.mockImplementationOnce(async () => { throw duplicateError; });
  await processDelivery({ ...retryHeaders, 'x-replay-id': 'replay-1' });
  await checkMetrics({ stored: 1, duplicate: 1, retry: 1 }, 1);
  checkLog(debug, 'duplicate', 1);
  const [replayFilter, replayUpdate] = updateOne.mock.calls.at(-1).arguments;
  assert.equal(replayFilter._id.key, 'replay-1');
  assert.equal(replayUpdate.$setOnInsert.outcome, 'duplicate');

  Event.db.transaction.mock.mockImplementationOnce(async () => { throw transientError; });
  await processDelivery({ 'x-retry-count': 3, 'x-replay-id': 'replay-2' });
  assert.equal(updateOne.mock.calls.at(-1).arguments[1].$setOnInsert.outcome, 'failed');
  await processDelivery({}, '{invalid-json');
  await checkMetrics({ stored: 1, duplicate: 1, retry: 1 }, 1);

  Event.db.transaction.mock.mockImplementationOnce(async () => { throw transientError; });
  channel.sendToQueue.mock.mockImplementationOnce((_queue, _content, _properties, confirm) => {
    confirm(new Error('Publish failed'));
  });
  deliver({ content: Buffer.from(JSON.stringify(retryMessage)), properties: {} });
  await consumer;
  assert.equal(error.mock.calls.at(-1).arguments[1], 'Event delivery interrupted');
  await checkMetrics({ stored: 1, duplicate: 1, retry: 1 }, 1);
});
