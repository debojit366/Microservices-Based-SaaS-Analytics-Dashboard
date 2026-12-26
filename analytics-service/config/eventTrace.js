import mongoose from 'mongoose';
import { logger } from './logger.js';

export function writeEventOutcome(event, kind, key, at, details = {}, options = {}) {
    const userId = event.userId.toLowerCase();
    const { eventId } = event;
    return mongoose.connection.collection('eventoutcomes').updateOne(
        { _id: { userId, eventId, kind, key } },
        { $setOnInsert: { userId, eventId, kind, at, ...details } },
        { upsert: true, ...options },
    );
}

export async function recordEventOutcome(event, kind, key, at, details) {
    try {
        await writeEventOutcome(event, kind, key, at, details, { timeoutMS: 1500 });
    } catch (error) {
        logger.warn({ err: error, eventId: event.eventId, kind }, 'Event outcome tracking write failed');
    }
}

async function updateTrace(requestId, filter, update) {
    if (!requestId) return;
    try {
        await mongoose.connection.collection('eventtraces').updateOne({ _id: requestId, ...filter }, update, { timeoutMS: 1500 });
    } catch (error) {
        logger.warn({ err: error, requestId }, 'Event trace update failed');
    }
}

export function recordProcessingStarted(requestId, startedAt) {
    return updateTrace(requestId, { firstCommittedAt: null }, {
        $set: { workerStatus: 'processing', processingStartedAt: startedAt },
    });
}

export function recordProcessingAttempt(requestId, attempt) {
    return updateTrace(requestId, {}, [{
        $set: {
            // Replays can append attempts on the original trace after it has committed.
            workerStatus: { $cond: [{ $ifNull: ['$firstCommittedAt', false] }, 'stored', attempt.status] },
            ...(attempt.status === 'stored' && {
                firstCommittedAt: { $ifNull: ['$firstCommittedAt', attempt.finishedAt] },
            }),
            attempts: { $slice: [{ $concatArrays: [{ $ifNull: ['$attempts', []] }, [attempt]] }, -20] },
        },
    }]);
}
