import rateLimit from 'express-rate-limit';
import RedisStore from 'rate-limit-redis';
import redisClient from './redis.js';

const requestsPerMinute = Number(process.env.INGESTION_RATE_LIMIT_PER_MINUTE ?? 1200);
if (!Number.isSafeInteger(requestsPerMinute) || requestsPerMinute < 1) {
    throw new Error('INGESTION_RATE_LIMIT_PER_MINUTE must be a positive integer');
}

// Redis shares the per-minute counters across ingestion instances.
export const apiRateLimiter = rateLimit({
    ...(process.env.RATE_LIMIT_BY_ACCOUNT === '1' && {
        keyGenerator: (req) => req.user.userId,
    }),
    store: new RedisStore({
        // Translate rate-limit operations into commands sent through the shared Redis client.
        sendCommand: async (...args) => {
            if (!redisClient.isOpen) {
                await redisClient.connect();
            }
            return redisClient.sendCommand(args);
        },
    }),
    windowMs: 1 * 60 * 1000,
    limit: requestsPerMinute,
    message: {
        success: false,
        error: 'Too many requests, Please try again after a minute.'
    },
    standardHeaders: true,
    legacyHeaders: false,
});
