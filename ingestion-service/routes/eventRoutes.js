import express from 'express';
import { trackEvent } from '../controllers/eventController.js';
import { apiRateLimiter } from '../config/rateLimiter.js';import verifyApiKey from "../middleware/verifyApiKey.js";

const router = express.Router();

// Identify the account, apply the rate limit, then pass validated credentials to the event controller.
router.post('/track', verifyApiKey, apiRateLimiter, trackEvent);
export default router;
