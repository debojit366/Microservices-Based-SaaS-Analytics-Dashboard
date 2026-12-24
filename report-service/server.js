import { logger, requestLogger } from './config/logger.js';
import express from "express";
import mongoose from "mongoose";
import dotenv from "dotenv";
import cors from "cors";

import reportRoutes from "./routes/reportRoutes.js";

dotenv.config();

if (!process.env.JWT_ACCESS_SECRET?.trim()) {
  throw new Error('Set JWT_ACCESS_SECRET');
}

const app = express();
app.use(requestLogger);

app.use(
  cors({
    origin: "http://localhost:5173", // Frontend URL
    credentials: true,
  })
);
app.use(express.json());

app.use("/api/v1", reportRoutes);

const PORT = process.env.PORT || 5004;

// Open the database connection before the reporting API starts listening.
mongoose
  .connect(process.env.MONGO_URI)
  .then(() => {
    logger.info('MongoDB connected');
    app.listen(PORT, () => {
      logger.info({ port: PORT }, 'Report API listening');
    });
  })
  .catch((err) => {
    logger.error({ err }, 'MongoDB connection failed');
  });
