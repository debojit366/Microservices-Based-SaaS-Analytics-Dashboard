import { Types } from "mongoose";
import DailyAggregation from "../models/DailyAggregation.js";
import Event from "../models/Event.js";

const DAY_MS = 86_400_000;
const dateLabel = (time) => new Date(time).toISOString().slice(0, 10);

class ReportService {
 
  getRecentEvents(userId) {
    return Event.find({ userId }).sort({ createdAt: -1 }).limit(100).lean();
  }

  async getReport(userId, startDate, endDate) {
    const today = new Date().toISOString().split("T")[0];
    const start = Date.parse(startDate);
    const dayCount = (Date.parse(endDate) - start) / DAY_MS + 1;
    const previousStart = dateLabel(start - dayCount * DAY_MS);
    const previousEnd = dateLabel(start - DAY_MS);

    
    const [todayData, rangeData, previousData, totalEvents, recentEvents, visitorCounts] =
      await Promise.all([
        DailyAggregation.findOne({ date: today, userId }),
        DailyAggregation.getRange(userId, startDate, endDate),
        DailyAggregation.getRange(userId, previousStart, previousEnd),
        Event.countDocuments({ userId }), 
        this.getRecentEvents(userId),
        Event.aggregate([
          { $match: {
            userId: new Types.ObjectId(userId),
            visitorId: { $type: 'string' },
            createdAt: { $gte: new Date(start), $lt: new Date(start + dayCount * DAY_MS) },
          } },
          { $group: { _id: '$visitorId' } },
          { $count: 'total' },
        ]),
      ]);

    
    const eventDistribution = new Map();
    for (const day of rangeData) {
      if (day.eventBreakdown) {
        for (const [event, count] of day.eventBreakdown.entries()) {
          eventDistribution.set(event, (eventDistribution.get(event) || 0) + count);
        }
      }
    }

    const daysByDate = new Map(rangeData.map((day) => [day.date, day]));
    const labels = Array.from({ length: dayCount }, (_, index) => dateLabel(start + index * DAY_MS));
    const days = labels.map((date) => daysByDate.get(date));

    return {
      summary: {
        totalEvents,
        eventsToday: todayData?.totalEvents || 0,
        usersToday: todayData?.usersToday || 0,
        newUsersToday: todayData?.newUsers || 0,
        periodEvents: rangeData.reduce((total, day) => total + day.totalEvents, 0),
        previousPeriodEvents: previousData.reduce((total, day) => total + day.totalEvents, 0),
        periodSignups: rangeData.reduce((total, day) => total + day.newUsers, 0),
        periodUniqueVisitors: visitorCounts[0]?.total ?? 0,
      },

      charts: {
        labels,
        events: days.map((day) => day?.totalEvents || 0),
        usersToday: days.map((day) => day?.usersToday || 0),
        newUsers: days.map((day) => day?.newUsers || 0),
        eventDistribution: Object.fromEntries(eventDistribution),
        dailyEventBreakdown: days.map((day) => Object.fromEntries(day?.eventBreakdown ?? [])),
      },

      recentEvents,
    };
  }
}

export default new ReportService();
