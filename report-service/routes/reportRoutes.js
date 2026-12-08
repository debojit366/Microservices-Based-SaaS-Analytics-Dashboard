import express from "express";
import { getReport } from "../controllers/reportController.js";
import { authenticateUser } from "../middlewares/authMiddleware.js";
const router = express.Router();

// Verify the caller before running the report query.
router.get("/reports", authenticateUser, getReport);

export default router;