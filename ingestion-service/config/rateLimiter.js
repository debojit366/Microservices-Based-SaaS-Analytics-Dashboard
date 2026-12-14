import rateLimit from 'express-rate-limit';
import RedisStore from 'rate-limit-redis';
import redisClient from './redis.js';

// Allow ten requests per minute per client IP by default. Redis shares the counters across ingestion instances.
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
    max: 10,
    message: {
        success: false,
        error: 'Too many requests, Please try again after a minute.'
    },
    standardHeaders: true,
    legacyHeaders: false,
});
