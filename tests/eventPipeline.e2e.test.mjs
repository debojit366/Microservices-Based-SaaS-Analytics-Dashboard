import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';

const auth = process.env.TEST_AUTH_URL ?? 'http://localhost:5003';
const ingestion = process.env.TEST_INGESTION_URL ?? 'http://localhost:5001';
const reporting = process.env.TEST_REPORT_URL ?? 'http://localhost:5004';
const metricsUrl = process.env.TEST_METRICS_URL ?? 'http://localhost:5002/metrics';
const rabbitmq = process.env.TEST_RABBITMQ_URL;
const amqpUrl = process.env.TEST_AMQP_URL;
const queue = process.env.TEST_QUEUE_NAME ?? 'analytics_events';

// Apply a timeout to each HTTP call and include the response body in assertion failures.
async function request(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    signal: AbortSignal.timeout(6_000),
  });
  const body = await response.json();
  assert.ok(response.ok, `${url} returned ${response.status}: ${JSON.stringify(body)}`);
  return body;
}

const post = (url, body, headers) => request(url, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', ...headers },
  body: JSON.stringify(body),
});

async function workerMetrics() {
  const response = await fetch(metricsUrl, { signal: AbortSignal.timeout(6_000) });
  assert.equal(response.status, 200);
  return response.text();
}

async function processingCounts() {
  const body = await workerMetrics();
  const samples = [...body.matchAll(/^analytics_processing_events_total\{outcome="(\w+)"\} (\d+)$/gm)];
  return Object.fromEntries(samples.map(([, outcome, count]) => [outcome, Number(count)]));
}

function rabbitPost(path, body) {
  const token = Buffer.from(process.env.TEST_RABBITMQ_CREDENTIALS ?? 'guest:guest').toString('base64');
  return post(`${rabbitmq}/api/${path}`, body, { Authorization: `Basic ${token}` });
}

async function publishToWorker(messageId, payload, properties, routingKey = queue) {
  const result = await rabbitPost('exchanges/%2F/amq.default/publish', {
    properties: { message_id: messageId, ...properties },
    routing_key: routingKey,
    payload,
    payload_encoding: 'string',
  });
  assert.equal(result.routed, true);
}

async function deadLetterHeaders(messageId) {
  const messages = await rabbitPost(`queues/%2F/${encodeURIComponent(queue + '.dead-letter')}/get`, {
    count: 100, ackmode: 'ack_requeue_true', encoding: 'auto', truncate: 500,
  });
  return messages.find((message) => message.properties.message_id === messageId)?.properties.headers;
}

// Retry assertions while asynchronous processing catches up, then surface the last failure.
async function eventually(check) {
  const deadline = Date.now() + 40_000;
  while (true) {
    try {
      return await check();
    } catch (error) {
      if (Date.now() >= deadline) throw error;
      await delay(500);
    }
  }
}

test('accounts have isolated totals and duplicate deliveries increment once', async () => {
  const register = () => post(`${auth}/api/auth/signup`, {
    email: `${randomUUID()}@example.test`,
    password: randomUUID(),
  });
  const [alice, bob] = await Promise.all([register(), register()]);
  const timestamp = new Date().toISOString();
  const date = timestamp.slice(0, 10);
  const eventId = randomUUID();
  const send = (account, event) => post(`${ingestion}/api/v1/analytics/track`, {
    timestamp, visitorId: 'visitor-1', ...event,
  }, { 'x-api-key': account.apiKey });
  const report = async (account) => (await request(
    `${reporting}/api/v1/reports?startDate=${date}&endDate=${date}`,
    { headers: { Authorization: `Bearer ${account.accessToken}` } },
  )).data;

  const traces = async (account, status) => (await request(
    `${reporting}/api/v1/event-traces?${new URLSearchParams({ eventId, ...(status && { status }) })}`,
    { headers: { Authorization: `Bearer ${account.accessToken}` } },
  )).data;

  const aliceEvent = { eventId, eventType: 'page_view' };
  const before = await processingCounts();
  // Repeat Alice's delivery and reuse the same ID on Bob's account to test both parts of the unique key.
  await Promise.all([
    send(alice, aliceEvent),
    send(alice, aliceEvent),
    send(alice, { eventId: randomUUID(), eventType: 'add_to_cart' }),
    send(bob, { eventId, eventType: 'user_signup' }),
  ]);

  // Check each account's summary, chart breakdown, recent events, and visitor counts independently.
  async function checkReports() {
    const [aliceReport, bobReport] = await Promise.all([report(alice), report(bob)]);
    assert.equal(aliceReport.summary.totalEvents, 2);
    assert.equal(aliceReport.summary.periodEvents, 2);
    assert.equal(aliceReport.summary.periodUniqueVisitors, 1);
    assert.deepEqual(aliceReport.charts.eventDistribution, { page_view: 1, add_to_cart: 1 });
    assert.equal(aliceReport.recentEvents.length, 2);
    assert.equal(aliceReport.recentEvents.filter((event) => event.eventId === eventId).length, 1);
    assert.ok(aliceReport.recentEvents.every((event) => event.visitorId === 'visitor-1'));
    assert.equal(bobReport.summary.totalEvents, 1);
    assert.equal(bobReport.summary.periodEvents, 1);
    assert.equal(bobReport.summary.periodUniqueVisitors, 1);
    assert.deepEqual(bobReport.charts.eventDistribution, { user_signup: 1 });
    assert.equal(bobReport.recentEvents.length, 1);
    assert.equal(bobReport.recentEvents[0].eventType, 'user_signup');
  }

  // Ingestion responds before the worker finishes, so wait for the reports to reflect the writes.
  await eventually(checkReports);
  await eventually(async () => {
    const [aliceTraces, bobTraces] = await Promise.all([traces(alice), traces(bob)]);
    assert.equal(aliceTraces.length, 2);
    assert.equal(bobTraces.length, 1);
    assert.equal(bobTraces[0].eventType, 'user_signup');
    assert.equal(bobTraces[0].status, 'stored');
    assert.equal(bobTraces[0].attempts[0].status, 'stored');
    assert.deepEqual(aliceTraces.map((trace) => trace.status).sort(), ['duplicate', 'stored']);
    assert.notEqual(aliceTraces[0]._id, aliceTraces[1]._id);
    for (const trace of aliceTraces) {
      assert.equal(trace.eventType, 'page_view');
      assert.equal(trace.attempts[0].status, trace.status);
      assert.equal(trace.attempts[0].attempt, 1);
      assert.ok(trace.attempts[0].processingMs >= 0);
      assert.ok(Date.parse(trace.attempts[0].finishedAt) >= Date.parse(trace.acceptedAt));
    }
  });
  assert.deepEqual(await processingCounts(), {
    stored: before.stored + 3, duplicate: before.duplicate + 1, retry: before.retry,
  });
  await send(alice, aliceEvent);
  await eventually(async () => {
    const duplicates = await traces(alice, 'duplicate');
    assert.equal(duplicates.length, 2);
    assert.ok(duplicates.every((trace) =>
      trace.status === 'duplicate' && trace.attempts.at(-1)?.status === 'duplicate',
    ));
  });
  await checkReports();
  assert.deepEqual(await processingCounts(), {
    stored: before.stored + 3, duplicate: before.duplicate + 2, retry: before.retry,
  });
});

test('report streams notify only the account whose event was committed', async (t) => {
  const controller = new AbortController();
  t.after(() => controller.abort());
  const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]);
  const url = `${reporting}/api/v1/reports/stream`;
  const unauthorized = await fetch(url, { signal });
  assert.equal(unauthorized.status, 401);
  await unauthorized.body.cancel();

  async function openStream() {
    const account = await post(`${auth}/api/auth/signup`, {
      email: `${randomUUID()}@example.test`,
      password: randomUUID(),
    });
    const headers = { Authorization: `Bearer ${account.accessToken}` };
    const response = await fetch(url, { headers, signal });
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type'), /^text\/event-stream/);

    async function* updates() {
      let buffer = '';
      for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
        const frames = (buffer + chunk).split('\n\n');
        buffer = frames.pop();
        for (const frame of frames) {
          if (frame === 'data: report') yield frame;
        }
      }
    }

    const stream = updates();
    assert.equal((await stream.next()).done, false, 'initial report signal');
    return { account, headers, stream };
  }

  const [alice, bob] = await Promise.all([openStream(), openStream()]);
  const bobUpdate = bob.stream.next();
  bobUpdate.catch(() => {}); // Teardown aborts the pending read.
  const eventId = randomUUID();
  await post(`${ingestion}/api/v1/analytics/track`, { eventType: 'page_view', eventId }, {
    'x-api-key': alice.account.apiKey,
  });
  assert.equal((await alice.stream.next()).done, false, 'new report signal');
  const { data } = await request(`${reporting}/api/v1/reports`, { headers: alice.headers });
  assert.ok(data.recentEvents.some((event) => event.eventId === eventId));
  assert.equal(await Promise.race([bobUpdate, delay(500, 'no update')]), 'no update');
});

test('invalid broker deliveries are dead-lettered', { skip: !rabbitmq }, async () => {
  const messageId = randomUUID();
  const before = await processingCounts();
  await publishToWorker(messageId, '{invalid-json');

  await eventually(async () => {
    assert.equal((await deadLetterHeaders(messageId))?.['x-failure-reason'], 'invalid-event');
  });
  assert.deepEqual(await processingCounts(), before);
});

test('failed writes count only confirmed retries until the delivery is dead-lettered', { skip: !rabbitmq }, async () => {
  const eventId = randomUUID();
  // JSON accepts this metadata key, but BSON serialization rejects the null byte.
  const before = await processingCounts();
  await publishToWorker(eventId, JSON.stringify({
    eventId, userId: '000000000000000000000001', eventType: 'page_view', 'invalid\0key': true,
  }));

  await eventually(async () => {
    const headers = await deadLetterHeaders(eventId);
    assert.equal(headers?.['x-failure-reason'], 'persistence-error');
    assert.equal(headers['x-retry-count'], 3);
  });
  assert.deepEqual(await processingCounts(), {
    stored: before.stored, duplicate: before.duplicate, retry: before.retry + 3,
  });
});

test('request-to-commit latency uses server timestamps and survives duplicate replays', async () => {
  const account = await post(`${auth}/api/auth/signup`, {
    email: `${randomUUID()}@example.test`, password: randomUUID(),
  });
  const eventId = randomUUID();
  const timestamp = '2000-01-01T00:00:00.000Z';
  const event = { eventId, eventType: 'page_view', timestamp, serverReceivedAt: timestamp };
  const send = () => post(`${ingestion}/api/v1/analytics/track`, event, {
    'x-api-key': account.apiKey, 'x-server-received-at': timestamp,
  });
  const traces = async () => (await request(`${reporting}/api/v1/event-traces?eventId=${eventId}`, {
    headers: { Authorization: `Bearer ${account.accessToken}` },
  })).data;

  async function latencySamples() {
    const metric = 'analytics_event_processing_latency_seconds';
    const body = await workerMetrics();
    assert.ok(body.includes(`# TYPE ${metric} histogram\n`));
    const sample = (suffix) => {
      const prefix = `${metric}${suffix} `;
      const line = body.split('\n').find((item) => item.startsWith(prefix));
      assert.ok(line, `Missing sample ${prefix}`);
      return Number(line.slice(prefix.length));
    };
    const count = sample('_count');
    assert.equal(sample('_bucket{le="+Inf"}'), count);
    return { count, sum: sample('_sum') };
  }

  const before = await latencySamples();
  await send();
  const original = await eventually(async () => {
    const [trace] = await traces();
    assert.equal(trace?.status, 'stored');
    const validationTime = Date.parse(trace.acceptedAt) - Date.parse(trace.serverReceivedAt);
    assert.ok(validationTime >= 0 && validationTime < 6_000);
    assert.ok(Date.parse(trace.firstCommittedAt) >= Date.parse(trace.serverReceivedAt));
    assert.equal(trace.firstCommittedAt, trace.attempts[0].finishedAt);
    return trace;
  });
  const afterCommit = await latencySamples();
  const elapsed = (Date.parse(original.firstCommittedAt) - Date.parse(original.serverReceivedAt)) / 1000;
  assert.equal(afterCommit.count, before.count + 1);
  assert.ok(Math.abs(afterCommit.sum - before.sum - elapsed) < 1e-9);

  await send();
  await eventually(async () => {
    const duplicate = (await traces()).find((trace) => trace.status === 'duplicate');
    assert.ok(duplicate?.serverReceivedAt);
    assert.equal(duplicate.firstCommittedAt, undefined);
  });

  if (rabbitmq) {
    const { userId } = JSON.parse(Buffer.from(account.accessToken.split('.')[1], 'base64url'));
    await publishToWorker(eventId, JSON.stringify({ ...event, userId }), {
      correlation_id: original._id, headers: { 'x-server-received-at': original.serverReceivedAt },
    });
    await eventually(async () => {
      const replayed = (await traces()).find((trace) => trace._id === original._id);
      assert.equal(replayed?.attempts.at(-1)?.status, 'duplicate');
      assert.equal(replayed.status, 'stored');
      assert.equal(replayed.firstCommittedAt, original.firstCommittedAt);
      assert.equal(replayed.serverReceivedAt, original.serverReceivedAt);
    });
  }
  assert.deepEqual(await latencySamples(), afterCommit);
});

test('ingestion exposes tracking request duration by HTTP status', async () => {
  const metric = 'ingestion_track_request_duration_seconds';
  const route = '/api/v1/analytics/track';
  const scrape = async () => {
    const response = await fetch(`${ingestion}/metrics`, { signal: AbortSignal.timeout(6_000) });
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type'), /^text\/plain; version=0\.0\.4/);
    const body = await response.text();
    assert.ok(body.includes(`# TYPE ${metric} histogram\n`));
    return new Map(body.trim().split('\n').filter((line) => line.startsWith(metric)).map((line) => {
      const [series, value] = line.split(' ');
      return [series, Number(value)];
    }));
  };
  const account = await post(`${auth}/api/auth/signup`, {
    email: `${randomUUID()}@example.test`, password: randomUUID(),
  });
  const before = await scrape();

  async function send(path, method, status, body, apiKey) {
    const response = await fetch(`${ingestion}${path}`, {
      method, body, signal: AbortSignal.timeout(6_000),
      headers: { 'Content-Type': 'application/json', ...(apiKey && { 'X-API-Key': apiKey }) },
    });
    assert.equal(response.status, status);
    assert.ok(response.headers.get('x-request-id'));
    await response.text();
  }

  await send(route, 'POST', 202, '{"eventType":"page_view"}', account.apiKey);
  await send(route, 'POST', 400, '{}', account.apiKey);
  await send(`${route}/?source=test`, 'POST', 401, '{}');
  await send(route, 'POST', 500, '{invalid');
  await send(route, 'GET', 404);
  await send(`${route}-other`, 'POST', 404, '{}');

  const after = await scrape();
  const countSeries = (status) => `${metric}_count{method="POST",route="${route}",status="${status}"}`;
  const expected = new Map([...before].filter(([series]) => series.startsWith(`${metric}_count`)));
  for (const status of [202, 400, 401, 500]) {
    const series = countSeries(status);
    const count = (before.get(series) ?? 0) + 1;
    expected.set(series, count);
    const labels = `method="POST",route="${route}",status="${status}"`;
    assert.equal(after.get(`${metric}_bucket{${labels},le="+Inf"}`), count);
    const sumSeries = `${metric}_sum{${labels}}`;
    assert.ok(after.get(sumSeries) > (before.get(sumSeries) ?? 0));
  }
  assert.deepEqual(new Map([...after].filter(([series]) => series.startsWith(`${metric}_count`))), expected);
});

test('recovery counts a stored replay once and preserves duplicate replay outcomes', { skip: !rabbitmq || !amqpUrl }, async () => {
  const account = await post(`${auth}/api/auth/signup`, {
    email: `${randomUUID()}@example.test`, password: randomUUID(),
  });
  const { userId } = JSON.parse(Buffer.from(account.accessToken.split('.')[1], 'base64url'));
  const headers = { Authorization: `Bearer ${account.accessToken}` };
  const recovery = async () => (await request(`${reporting}/api/v1/event-recovery`, { headers })).data;
  const traces = async (eventId) => (await request(`${reporting}/api/v1/event-traces?eventId=${eventId}`, { headers })).data;
  assert.equal((await recovery()).recoveryRate, null);

  async function replay(event, requestId) {
    const messageId = randomUUID();
    await publishToWorker(messageId, JSON.stringify(event), {
      correlation_id: requestId,
      headers: { 'x-failure-reason': 'persistence-error' },
    }, `${queue}.dead-letter`);
    const { stdout } = await promisify(execFile)(process.execPath, [
      'analytics-service/scripts/deadLetters.js', 'replay', '--user-id', userId,
      '--event-id', event.eventId, '--limit', '1000',
    ], { env: { ...process.env, RABBITMQ_URL: amqpUrl, QUEUE_NAME: queue }, timeout: 8_000 });
    const replayId = stdout.match(/with replay ID ([\da-f-]{36})\./)?.[1];
    assert.ok(replayId, stdout);
    return replayId;
  }

  const event = { userId, eventId: randomUUID(), eventType: 'page_view' };
  // JSON runs through the worker, then BSON serialization fails and triggers a retry.
  const failedMessageId = randomUUID();
  await publishToWorker(failedMessageId, JSON.stringify({ ...event, 'invalid\0key': true }), {
    headers: { 'x-retry-count': 2 },
  });
  await eventually(async () => {
    const result = await recovery();
    assert.equal(result.failed, 1);
    assert.equal(result.recovered, 0);
  });
  const storedReplayId = await replay(event);
  await eventually(async () => {
    const result = await recovery();
    assert.equal(result.failed, 1);
    assert.equal(result.recovered, 1);
    assert.equal(result.recoveryRate, 1);
  });

  // Use an event with an ingestion request trace to check how a duplicate replay is reported.
  const existing = { ...event, eventId: randomUUID() };
  await post(`${ingestion}/api/v1/analytics/track`, existing, { 'x-api-key': account.apiKey });
  const original = await eventually(async () => {
    const [trace] = await traces(existing.eventId);
    assert.equal(trace?.status, 'stored');
    return trace;
  });
  const duplicateReplayId = await replay(existing, original._id);
  assert.notEqual(duplicateReplayId, storedReplayId);
  await eventually(async () => {
    const [trace] = await traces(existing.eventId);
    const attempt = trace.attempts.at(-1);
    assert.equal(attempt.replayId, duplicateReplayId);
    assert.equal(attempt.replayOutcome, 'duplicate');
    assert.equal(trace.firstCommittedAt, original.firstCommittedAt);
  });
  await eventually(async () => assert.equal((await deadLetterHeaders(failedMessageId))?.['x-retry-count'], 3));
  await publishToWorker(randomUUID(), JSON.stringify({ ...existing, timestamp: 'invalid' }));
  await eventually(async () => {
    const result = await recovery();
    assert.equal(result.failed, 2);
    assert.equal(result.recovered, 1);
    assert.equal(result.recoveryRate, 0.5);
  });
});
