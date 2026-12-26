import mongoose from 'mongoose';
import { logger } from './logger.js';

export async function recordPublishFailure(userId, eventId, requestId, publishFailedAt) {
    try {
        const kind = 'publish_failed';
        await mongoose.connection.collection('eventoutcomes').updateOne(
            { _id: { userId, eventId, kind, key: requestId } },
            { $setOnInsert: { userId, eventId, kind, at: publishFailedAt, publishFailedAt } },
            { upsert: true, timeoutMS: 1500 },
        );
    } catch (error) {
        logger.warn({ err: error, requestId }, 'Publish failure tracking write failed');
    }
}

export async function writeTrace(requestId, update, options) {
    if (!requestId) return;
    try {
        await mongoose.connection.collection('eventtraces').updateOne({ _id: requestId }, update, { ...options, timeoutMS: 1500 });
    } catch (error) {
        logger.warn({ err: error, requestId }, 'Event trace update failed');
    }
}
