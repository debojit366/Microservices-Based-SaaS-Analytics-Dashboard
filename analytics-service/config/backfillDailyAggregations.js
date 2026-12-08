import mongoose from 'mongoose';
import DailyAggregation from '../models/DailyAggregation.js';
import Event from '../models/Event.js';

// Rebuild account-specific daily totals from raw events saved before the rollup format changed.
export default async function backfillDailyAggregations() {
  await DailyAggregation.createIndexes();

  const migrations = mongoose.connection.collection('migrations');
  const migration = { _id: 'user-daily-aggregations' };
  // A completion record skips this rebuild on future worker restarts.
  if (await migrations.findOne(migration)) return;

  // Count historical raw events by account, UTC date, and event type before live consumption starts.
  await Event.aggregate([
    { $match: { userId: { $type: 'objectId' }, createdAt: { $type: 'date' }, eventType: { $type: 'string' } } },
    {
      $group: {
        _id: {
          userId: '$userId',
          date: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } },
          eventType: '$eventType',
        },
        count: { $sum: 1 },
      },
    },
    {
      $group: {
        _id: { userId: '$_id.userId', date: '$_id.date' },
        totalEvents: { $sum: '$count' },
        newUsers: { $sum: { $cond: [{ $eq: ['$_id.eventType', 'user_signup'] }, '$count', 0] } },
        eventCounts: { $push: { k: '$_id.eventType', v: '$count' } },
        trackedEvents: {
          $max: { $in: ['$_id.eventType', ['login', 'user_signup']] },
        },
      },
    },
    {
      $project: {
        _id: 0,
        userId: '$_id.userId',
        date: '$_id.date',
        totalEvents: 1,
        newUsers: 1,
        eventBreakdown: { $arrayToObject: '$eventCounts' },
        usersTodayIds: { $cond: ['$trackedEvents', ['$_id.userId'], []] },
        createdAt: '$$NOW',
        updatedAt: '$$NOW',
      },
    },
    {
      $merge: {
        into: DailyAggregation.collection.name,
        on: ['userId', 'date'],
        // Replace totals so restarting midway through the rebuild cannot double-count a day.
        whenMatched: 'replace',
        whenNotMatched: 'insert',
      },
    },
  ]).allowDiskUse(true);

  await migrations.insertOne({ ...migration, completedAt: new Date() });
}
