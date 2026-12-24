import express from 'express';
import { signup, login, refresh, logout } from '../controllers/authController.js';

import { limitAuthAttempts } from '../config/authRateLimiter.js';

const router = express.Router();

// Mount the public account and session endpoints under the prefix configured by the auth server.
router.post('/signup', limitAuthAttempts('signup', 20), signup);
router.post('/login', limitAuthAttempts('login', 60), login);
router.post('/refresh', refresh);
router.post('/logout', logout);

export default router;