import { once } from 'node:events';
import { createServer } from 'node:http';

const metric = 'analytics_processing_events_total';
const outcomes = new Map([['stored', 0], ['duplicate', 0], ['retry', 0]]);

export function countProcessingOutcome(outcome) {
  const count = outcomes.get(outcome) + 1;
  outcomes.set(outcome, count);
  return count;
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
    response.writeHead(200, { 'Content-Type': 'text/plain; version=0.0.4; charset=utf-8' });
    response.end(`${lines.join('\n')}\n`);
  });

  const listening = once(server, 'listening');
  server.listen(port);
  await listening;
  return server;
}
