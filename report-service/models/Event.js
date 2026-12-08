import mongoose from "mongoose";
// Read raw worker events for recent activity, account totals, and distinct visitor counts.
const eventSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    eventId: String,
    visitorId: String,
    eventType: {
      type: String,
      required: true,
      trim: true,
      index: true,
    },
    metadata: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },
  },
  {
    timestamps: { createdAt: 'createdAt', updatedAt: false },
  }
);

eventSchema.index({ createdAt: -1 }); 
eventSchema.index({ eventType: 1, createdAt: -1 });
eventSchema.index({ userId: 1, createdAt: -1 }); 

export default mongoose.model('Event', eventSchema);
