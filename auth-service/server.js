import express from 'express';
import cors from 'cors';
import 'dotenv/config';
import authRoutes from './routes/authRoutes.js';
import { connectDB } from './config/db.js';
import { connectRedis } from './config/redis.js';
import cookieParser from 'cookie-parser';


for (const name of ['JWT_ACCESS_SECRET', 'JWT_REFRESH_SECRET']) {
    if (!process.env[name]?.trim()) throw new Error(`Set ${name}`);
}

const app = express();
if (process.env.AUTH_BEHIND_CADDY === '1') app.set('trust proxy', 'loopback');
app.use(cookieParser());
app.use(cors({
    origin: process.env.FRONTEND_ORIGIN || true,
    credentials: true,
}));
app.use(express.json());
app.use(express.static('public'));
app.get('/healthz', (_req, res) => res.sendStatus(200));
app.use('/api/auth', authRoutes);

const PORT = process.env.PORT || 5003;

// Connect to MongoDB and Redis before opening the authentication HTTP port.
async function startServer() {
    try {
        await connectDB();
        await connectRedis();

        app.listen(PORT, () => {
            console.log(`🔐 [Auth Service] Running on port ${PORT}`);
        });
    } catch (err) {
        console.error('⚠️ [System Alert] Auth-service failed to start. Retrying in 5s...', err.message);
        setTimeout(startServer, 5000);
    }
}

startServer();
