import { logger } from './logger.js';
import { createClient } from 'redis';

const REDIS_URL = process.env.REDIS_URL || 'redis://redis:6379';
const redisClient = createClient({ url: REDIS_URL });

redisClient.on('error', (err) => logger.error({ err }, 'Redis client error'));
redisClient.on('connect', () => logger.info('Redis connected'));

// Open the Redis client once so auth handlers can cache API-key lookups for ingestion.
export const connectRedis = async () => {
    if (!redisClient.isOpen) await redisClient.connect();
    return redisClient;
};

export default redisClient;