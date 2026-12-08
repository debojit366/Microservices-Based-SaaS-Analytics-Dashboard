import express from 'express';
import { signup, login, refresh, logout } from '../controllers/authController.js';

const router = express.Router();

// Mount the public account and session endpoints under the prefix configured by the auth server.
router.post('/signup', signup);
router.post('/login', login);
router.post('/refresh', refresh);
router.post('/logout', logout);

export default router;