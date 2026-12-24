import { createHash } from 'node:crypto';
import redisClient from './redis.js';

const windowSeconds = 15 * 60;
const increment = `
    local count = redis.call('INCR', KEYS[1])
    if count == 1 then redis.call('EXPIRE', KEYS[1], ARGV[1]) end
    return {count, redis.call('TTL', KEYS[1])}
`;

async function checkLimit(res, key, limit) {
    const digest = createHash('sha256').update(key).digest('hex');
    const [count, ttl] = await redisClient.eval(increment, {
        keys: [`auth-limit:${digest}`],
        arguments: [String(windowSeconds)],
    });
    if (count <= limit) return false;

    res.set('Retry-After', String(Math.max(1, ttl)));
    res.status(429).json({ success: false, error: 'Too many attempts. Try again later.' });
    return true;
}

export const limitAuthAttempts = (action, ipLimit) => async (req, res, next) => {
    try {
        if (await checkLimit(res, `${action}:ip:${req.ip}`, ipLimit)) return;

        const email = req.body?.email;
        if (action === 'login' && typeof email === 'string' && email.trim() && email.length <= 254) {
            if (await checkLimit(res, `login:email:${email.trim().toLowerCase()}`, 10)) return;
        }

        next();
    } catch (error) {
        console.error('Auth rate limiter failed:', error.message);
        res.status(503).json({ success: false, error: 'Authentication temporarily unavailable' });
    }
};