import 'dotenv/config';
import { setTimeout as delay } from 'node:timers/promises';
import { connectDB } from './config/db.js';
import { startEventConsumer } from './consumer/eventConsumer.js';
import backfillDailyAggregations from './config/backfillDailyAggregations.js';
import Event from './models/Event.js';

async function startWorker() {
  await connectDB();
  // Build the deduplication index and restore historical totals before consuming new events.
  await Event.createIndexes();
  await backfillDailyAggregations();

  // A closed RabbitMQ connection ends the consumer. Start a fresh one after a short delay.
  for (;;) {
    try {
      await startEventConsumer();
    } catch (error) {
      console.error('Event consumer unavailable:', error.message);
    }
    await delay(5_000);
  }
}

startWorker().catch((error) => {
  console.error('Analytics worker startup failed:', error.message);
  process.exit(1);
});
