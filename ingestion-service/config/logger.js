import 'dotenv/config';
import pino from 'pino';
import { randomUUID } from 'node:crypto';
import pinoHttp from 'pino-http';

export const logger = pino({
    name: 'ingestion-service',
    level: process.env.LOG_LEVEL || 'info',
    serializers: {
        err: (error) => ({ type: error?.name, code: error?.code }),
    },
    redact: [
        'req.headers.authorization', 'req.headers.cookie', 'req.headers["x-api-key"]',
        'res.headers["set-cookie"]',
    ],
});

const requestFields = (req, _res, fields) => ({
    ...fields,
    method: req.method,
    route: req.route?.path,
});

export const requestLogger = pinoHttp({
    logger,
    genReqId(_req, res) {
        const id = randomUUID();
        res.setHeader('X-Request-Id', id);
        return id;
    },
    quietReqLogger: true,
    quietResLogger: true,
    customAttributeKeys: { reqId: 'requestId' },
    customSuccessObject: requestFields,
    customErrorObject: (req, res, _error, fields) => requestFields(req, res, fields),
    wrapSerializers: false,
    serializers: {
        res: (res) => ({ statusCode: res.statusCode }),
        err: (error) => ({ type: error?.name, code: error?.code }),
    },
    autoLogging: { ignore: (req) => /^\/healthz(?:\?|$)/.test(req.url) },
    customLogLevel(_req, res, error) {
        if (error || res.statusCode >= 500) return 'error';
        if (res.statusCode >= 400) return 'warn';
        return 'info';
    },
});
