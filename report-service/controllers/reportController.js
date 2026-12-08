import reportService from "../services/reportService.js";

const DAY_MS = 86_400_000;

// Accept a real calendar date in YYYY-MM-DD format and convert it to a UTC timestamp.
function parseDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return NaN;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value ? date.getTime() : NaN;
}

// Validate the selected dates and build the report for the account identified by the JWT.
export const getReport = async (req, res) => {
  try {
    const now = Date.now();
    const { startDate = new Date(now - 6 * DAY_MS).toISOString().slice(0, 10), endDate = new Date(now).toISOString().slice(0, 10) } = req.query;
    const start = parseDate(startDate);
    const end = parseDate(endDate);
    if (!(end >= start && end - start < 366 * DAY_MS)) {
      return res.status(400).json({ success: false, message: "Choose a valid date range of up to 366 days." });
    }
    
    
    const userId = req.user.id || req.user._id || req.user.userId; 

    const report = await reportService.getReport(
      userId,
      startDate,
      endDate
    );

    res.json({
      success: true,
      data: report,
    });
  } catch (err) {
    res.status(500).json({
      success: false,
      message: err.message,
    });
  }
};
