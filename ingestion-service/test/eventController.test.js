import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import amqp from 'amqplib';
import mongoose from 'mongoose';
import { trackEvent } from '../controllers/eventController.js';

test('a broker publish failure records the request and its logical event', async (t) => {
  const channel = new EventEmitter();
  channel.assertQueue = async () => {};
  channel.sendToQueue = (_queue, _content, _options, confirm) => confirm(new Error('Broker rejected publish'));
  const connection = new EventEmitter();
  connection.createConfirmChannel = async () => channel;
  t.mock.method(amqp, 'connect', async () => connection);
  const collections = new Map(['eventoutcomes', 'eventtraces'].map((name) => [name, t.mock.fn(async () => {})]));
  t.mock.method(mongoose.connection, 'collection', (name) => ({ updateOne: collections.get(name) }));

  const userId = '000000000000000000000001';
  const eventId = 'publish-failure';
  const requestId = 'request-1';
  const req = { user: { userId }, body: { eventId, eventType: 'page_view' }, id: requestId, log: { error() {} } };
  const res = { locals: { serverReceivedAt: new Date() }, status: t.mock.fn(() => res), json() {} };
  await trackEvent(req, res);

  assert.equal(res.status.mock.calls[0].arguments[0], 503);
  const [filter, update] = collections.get('eventoutcomes').mock.calls[0].arguments;
  assert.deepEqual(filter._id, { userId, eventId, kind: 'publish_failed', key: requestId });
  const traceFailure = collections.get('eventtraces').mock.calls.at(-1).arguments[1].$set;
  assert.equal(traceFailure.publishStatus, 'publish_failed');
  assert.equal(update.$setOnInsert.publishFailedAt, traceFailure.publishFailedAt);
});
