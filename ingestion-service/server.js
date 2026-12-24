import { logger, requestLogger } from './config/logger.js';
import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import { connectEventPublisher } from './config/eventPublisher.js';
import { connectDB } from './config/db.js';
import { connectRedis } from './config/redis.js';
import eventRoutes from './routes/eventRoutes.js';

const app = express();
app.use(requestLogger);
const PORT = process.env.PORT || 5001;

app.use(express.json());
app.use(cors());

app.use('/api/v1/analytics', eventRoutes);

// Send a consistent HTTP error when an exception reaches Express error handling.
app.use((err, req, res, next) => {
    req.log.error({ err }, 'Unhandled ingestion request error');
    res.status(500).json({ error: 'Something broke globally!' });
});

// Connect to Redis, RabbitMQ, and MongoDB before accepting event requests.
const startServer = async () => {
    try {
        await connectRedis();   
        await connectEventPublisher();
        await connectDB();
        app.listen(PORT, () => {
            logger.info({ port: PORT }, 'Ingestion API listening');
        });
    } catch (error) {
        logger.error({ err: error }, 'Ingestion API startup failed');
        process.exit(1);
    }
};

startServer();
