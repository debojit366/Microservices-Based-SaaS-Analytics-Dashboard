import Event from '../models/Event.js';
import DailyAggregation from '../models/DailyAggregation.js';
import { writeEventOutcome } from '../config/eventTrace.js';

// Record an event exactly once per account and update the daily rollup in the same transaction.
export async function persistEvent(event, replayId) {
  try {
    // The insert and counter update share one session. An error rolls back both writes.
    await Event.db.transaction(async (session) => {
      // Insert first so a redelivery hits the unique index before it reaches the counter.
      await new Event(event).save({ session });
      await DailyAggregation.incrementForEvent(
        event.eventType, event.userId, event.createdAt, session,
      );
      // These markers become visible only if the event and rollup commit.
      const at = new Date();
      await writeEventOutcome(event, 'stored', null, at, {}, { session });
      if (replayId) {
        await writeEventOutcome(event, 'replay', replayId, at, { replayId, outcome: 'stored' }, { session });
      }
    });
    return 'stored';
  } catch (error) {
    // Only the account/event ID index identifies a delivery we already committed.
    if (error.code === 11000 && error.keyPattern?.userId === 1 && error.keyPattern?.eventId === 1) {
      return 'duplicate';
    }
    throw error;
  }
}
