import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import { connectEventPublisher } from './config/eventPublisher.js';
import { connectDB } from './config/db.js';
import { connectRedis } from './config/redis.js';
import eventRoutes from './routes/eventRoutes.js';

const app = express();
const PORT = process.env.PORT || 5001;

app.use(express.json());
app.use(cors());

app.use('/api/v1/analytics', eventRoutes);

// Send a consistent HTTP error when an exception reaches Express error handling.
app.use((err, req, res, next) => {
    console.error('💥 Unhandled Exception:', err.stack);
    res.status(500).json({ error: 'Something broke globally!' });
});

// Connect to Redis, RabbitMQ, and MongoDB before accepting event requests.
const startServer = async () => {
    try {
        await connectRedis();   
        await connectEventPublisher();
        await connectDB();
        app.listen(PORT, () => {
            console.log(`Live and listening on port ${PORT}`);
        });
    } catch (error) {
        console.error('❌ Failed to start the server:', error.message);
        process.exit(1);
    }
};

startServer();
