import express from 'express';
import { trackEvent } from '../controllers/eventController.js';
import { apiRateLimiter } from '../config/rateLimiter.js';
import verifyApiKey from '../middleware/verifyApiKey.js';

export const analyticsPath = '/api/v1/analytics';
export const trackPath = '/track';

const router = express.Router();

// Identify the account, apply the rate limit, then pass validated credentials to the event controller.
router.post(trackPath, verifyApiKey, apiRateLimiter, trackEvent);
export default router;
