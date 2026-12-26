import express from "express";
import { streamReports } from "../controllers/reportStreamController.js";
import { getReport } from "../controllers/reportController.js";
import { authenticateUser } from "../middlewares/authMiddleware.js";
import { getEventRecovery, getEventTraces } from "../controllers/eventTraceController.js";
const router = express.Router();

// Verify the caller before running the report query.
router.get("/reports", authenticateUser, getReport);
router.get("/reports/stream", authenticateUser, streamReports);

router.get("/event-traces", authenticateUser, getEventTraces);
router.get("/event-recovery", authenticateUser, getEventRecovery);

export default router;
