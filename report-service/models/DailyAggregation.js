import mongoose from 'mongoose';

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

dailyAggregationSchema.virtual('usersToday').get(function () {
  return this.usersTodayIds?.length || 0;
});

dailyAggregationSchema.set('toJSON', { virtuals: true });
dailyAggregationSchema.set('toObject', { virtuals: true });

dailyAggregationSchema.statics.getRange = function (userId, startDateStr, endDateStr) {
  return this.find({ userId, date: { $gte: startDateStr, $lte: endDateStr } }).sort({ date: 1 });
};

export default mongoose.model('DailyAggregation', dailyAggregationSchema);
