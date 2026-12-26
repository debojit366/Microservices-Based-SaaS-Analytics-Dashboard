import { logger } from './logger.js';
import mongoose from 'mongoose';

const MONGO_URI = process.env.MONGO_URI || 'mongodb://mongo:27017/analytics_db';

// Connect to MongoDB so API-key checks can look up accounts when Redis has no cached match.
export const connectDB = async () => {
    try {
        await mongoose.connect(MONGO_URI);
        const traces = mongoose.connection.collection('eventtraces');
        await traces.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
        await traces.createIndex({ userId: 1, acceptedAt: -1, _id: -1 });
        const outcomes = mongoose.connection.collection('eventoutcomes');
        await outcomes.createIndex({ userId: 1, kind: 1, at: 1 });
        await outcomes.createIndex({ at: 1 }, { expireAfterSeconds: 7 * 86_400 });
        logger.info('MongoDB connected');
    } catch (err) {
        logger.error({ err }, 'MongoDB connection failed');
        throw err;
    }
};
