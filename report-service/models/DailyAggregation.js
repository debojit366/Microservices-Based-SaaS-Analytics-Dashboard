import mongoose from 'mongoose';

// Read the per-account daily documents written by the analytics worker.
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

// Expose the size of the legacy account activity list for existing API consumers.
dailyAggregationSchema.virtual('usersToday').get(function () {
  return this.usersTodayIds?.length || 0;
});

dailyAggregationSchema.set('toJSON', { virtuals: true });
dailyAggregationSchema.set('toObject', { virtuals: true });

// Find one account's daily totals within an inclusive date range, ordered for charting.
dailyAggregationSchema.statics.getRange = function (userId, startDateStr, endDateStr) {
  return this.find({ userId, date: { $gte: startDateStr, $lte: endDateStr } }).sort({ date: 1 });
};

export default mongoose.model('DailyAggregation', dailyAggregationSchema);
