import mongoose from "mongoose";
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

eventSchema.index({ userId: 1, eventId: 1 }, {
  unique: true,
  partialFilterExpression: { eventId: { $type: 'string' } },
});

export default mongoose.model('Event', eventSchema);
