import mongoose from "mongoose";
// Store individual events. The account ID scopes ownership, while the optional visitor ID tracks activity within the account.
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

// Each account can use an event ID once. Older records without an ID stay outside this index.
eventSchema.index({ userId: 1, eventId: 1 }, {
  unique: true,
  partialFilterExpression: { eventId: { $type: 'string' } },
});

export default mongoose.model('Event', eventSchema);
