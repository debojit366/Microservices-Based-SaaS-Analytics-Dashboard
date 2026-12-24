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
