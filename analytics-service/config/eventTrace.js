import mongoose from 'mongoose';
import { logger } from './logger.js';

export async function writeTrace(requestId, update, options) {
    if (!requestId) return;
    try {
        await mongoose.connection.collection('eventtraces').updateOne({ _id: requestId }, update, { ...options, timeoutMS: 1500 });
    } catch (error) {
        logger.warn({ err: error, requestId }, 'Event trace update failed');
    }
}

export function recordPersistenceOutcome(requestId, attempt) {
    return writeTrace(requestId, {
        $set: { workerStatus: attempt.status },
        $push: { attempts: { $each: [attempt], $slice: -20 } },
    });
}
