import mongoose from 'mongoose';

// Store one rollup per account and UTC date. The compound index below enforces that rule.
const dailyAggregationSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    date: {
      type: String,
      required: true,
    },
    totalEvents: {
      type: Number,
      default: 0,
    },
    newUsers: {
      type: Number,
      default: 0,
    },
    usersTodayIds: {
      type: [mongoose.Schema.Types.ObjectId],
      default: [],
    },
    eventBreakdown: {
      type: Map,
      of: Number,
      default: {},
    },
  },
  { timestamps: true, collection: 'userdailyaggregations' }
);

dailyAggregationSchema.index({ userId: 1, date: 1 }, { unique: true });

const TRACKED_FOR_USERS_TODAY = ['login', 'user_signup'];

dailyAggregationSchema.statics.incrementForEvent = async function (eventType, userId, eventDate, session) {
  // Use the event's UTC date so delayed processing still counts toward the day it happened.
  const dateStr = eventDate.toISOString().split('T')[0]; // 'YYYY-MM-DD'

  const update = {
    $inc: {
      totalEvents: 1,
      [`eventBreakdown.${eventType}`]: 1,
    },
  };

  if (eventType === 'user_signup') {
    update.$inc.newUsers = 1;
  }

  if (TRACKED_FOR_USERS_TODAY.includes(eventType)) {
    update.$addToSet = { usersTodayIds: userId };
  }

  // Create this account's daily document if needed. The session joins the raw event transaction.
  return this.updateOne({ userId, date: dateStr }, update, { upsert: true, session });

};

// Expose the size of the legacy account activity list as a computed response field.
dailyAggregationSchema.virtual('usersToday').get(function () {
  return this.usersTodayIds?.length || 0;
});

dailyAggregationSchema.set('toJSON', { virtuals: true });
dailyAggregationSchema.set('toObject', { virtuals: true });

export default mongoose.model('DailyAggregation', dailyAggregationSchema);
