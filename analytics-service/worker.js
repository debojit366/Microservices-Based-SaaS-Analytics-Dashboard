import { logger } from './config/logger.js';
import 'dotenv/config';
import { setTimeout as delay } from 'node:timers/promises';
import { connectDB } from './config/db.js';
import { startMetricsServer } from './config/processingMetrics.js';
import { startEventConsumer } from './consumer/eventConsumer.js';
import backfillDailyAggregations from './config/backfillDailyAggregations.js';
import Event from './models/Event.js';

async function startWorker() {
  await connectDB();
  // Build the deduplication index and restore historical totals before consuming new events.
  await Event.createIndexes();
  await backfillDailyAggregations();
  await startMetricsServer();

  // A closed RabbitMQ connection ends the consumer. Start a fresh one after a short delay.
  for (;;) {
    try {
      await startEventConsumer();
    } catch (error) {
      logger.error({ err: error }, 'Event consumer unavailable');
    }
    await delay(5_000);
  }
}

startWorker().catch((error) => {
  logger.fatal({ err: error }, 'Analytics worker startup failed');
  process.exit(1);
});
