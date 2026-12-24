import 'dotenv/config';
import pino from 'pino';

export const logger = pino({
    name: 'analytics-service',
    level: process.env.LOG_LEVEL || 'info',
    serializers: {
        err: (error) => ({ type: error?.name, code: error?.code }),
    },
    redact: [
        'req.headers.authorization', 'req.headers.cookie', 'req.headers["x-api-key"]',
        'res.headers["set-cookie"]',
    ],
});
