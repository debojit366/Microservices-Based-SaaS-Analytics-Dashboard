import { once } from 'node:events';
import { createServer } from 'node:http';

const metric = 'analytics_processing_events_total';
const outcomes = new Map([['stored', 0], ['duplicate', 0], ['retry', 0]]);
const latencyMetric = 'analytics_event_processing_latency_seconds';
const latencyBounds = [0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 20, 30, 60, 300, 3600];
const latencyBuckets = latencyBounds.map(() => 0);
let latencyCount = 0;
let latencySum = 0;

export function countProcessingOutcome(outcome) {
  const count = outcomes.get(outcome) + 1;
  outcomes.set(outcome, count);
  return count;
}

export function observeCommitLatency(serverReceivedAt, firstCommittedAt) {
  if (typeof serverReceivedAt !== 'string') return;
  const seconds = (firstCommittedAt.getTime() - Date.parse(serverReceivedAt)) / 1000;
  // The timestamps come from separate service clocks. Skip missing, invalid, or negative durations.
  if (!Number.isFinite(seconds) || seconds < 0) return;
  const bucket = latencyBounds.findIndex((bound) => seconds <= bound);
  if (bucket !== -1) latencyBuckets[bucket]++;
  latencyCount++;
  latencySum += seconds;
}

export async function startMetricsServer(port = Number(process.env.PORT || 5002)) {
  const server = createServer((request, response) => {
    if (request.url !== '/metrics') {
      response.writeHead(404).end();
      return;
    }
    if (request.method !== 'GET') {
      response.writeHead(405, { Allow: 'GET' }).end();
      return;
    }

    const lines = [
      `# HELP ${metric} Event processing outcomes reported by this worker.`,
      `# TYPE ${metric} counter`,
    ];
    for (const [outcome, count] of outcomes) {
      lines.push(`${metric}{outcome="${outcome}"} ${count}`);
    }
    lines.push(
      `# HELP ${latencyMetric} Seconds from ingestion request receipt to the first confirmed commit.`,
      `# TYPE ${latencyMetric} histogram`,
    );
    let cumulative = 0;
    for (const [index, bound] of latencyBounds.entries()) {
      cumulative += latencyBuckets[index];
      lines.push(`${latencyMetric}_bucket{le="${bound}"} ${cumulative}`);
    }
    lines.push(
      `${latencyMetric}_bucket{le="+Inf"} ${latencyCount}`,
      `${latencyMetric}_sum ${latencySum}`,
      `${latencyMetric}_count ${latencyCount}`,
    );
    response.writeHead(200, { 'Content-Type': 'text/plain; version=0.0.4; charset=utf-8' });
    response.end(`${lines.join('\n')}\n`);
  });

  const listening = once(server, 'listening');
  server.listen(port);
  await listening;
  return server;
}
