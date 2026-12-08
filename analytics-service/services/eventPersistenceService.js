import Event from '../models/Event.js';
import DailyAggregation from '../models/DailyAggregation.js';

export async function persistEvent(event) {
  try {
    await Event.db.transaction(async (session) => {
      await new Event(event).save({ session });
      await DailyAggregation.incrementForEvent(
        event.eventType, event.userId, event.createdAt, session,
      );
    });
  } catch (error) {
    if (error.code === 11000 && error.keyPattern?.userId === 1 && error.keyPattern?.eventId === 1) {
      return;
    }
    throw error;
  }
}
