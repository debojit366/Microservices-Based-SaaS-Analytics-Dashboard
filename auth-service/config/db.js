import { logger } from './logger.js';
import mongoose from 'mongoose';

const MONGO_URI = process.env.MONGO_URI || 'mongodb://mongo:27017/analytics_db';

// Connect to MongoDB before the auth server accepts requests that read or write accounts.
export const connectDB = async () => {
    try {
        await mongoose.connect(MONGO_URI);
        logger.info('MongoDB connected');
    } catch (err) {
        logger.error({ err }, 'MongoDB connection failed');
        throw err;
    }
};
