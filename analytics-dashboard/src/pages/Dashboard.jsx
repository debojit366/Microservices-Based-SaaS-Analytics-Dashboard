import { useEffect, useState } from "react";
import { Activity, BarChart3, CalendarDays, Clipboard, Eye, EyeOff, KeyRound, LogOut, RefreshCw, UserPlus, Users } from "lucide-react";
import { useNavigate } from "react-router-dom";
import API, { endSession } from "../api/axios.js";
import AnalyticsChart from "../components/AnalyticsChart";
import StatCard from "../components/StatCard";

const DAY_MS = 86_400_000;
const dateLabel = (time) => new Date(time).toISOString().slice(0, 10);
// Create an inclusive range of UTC dates. A seven-day range includes today and the preceding six days.
const makeRange = (days) => {
  const now = Date.now();
  return { startDate: dateLabel(now - (days - 1) * DAY_MS), endDate: dateLabel(now) };
};
const number = new Intl.NumberFormat();
const eventTime = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" });
const buttonStyle = "inline-flex items-center justify-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50";

// Compare two equally long periods and handle a zero baseline without dividing by zero.
function describeChange(current, previous) {
  if (previous === 0) return current === 0 ? "No events in the previous period" : "Up from 0 in the previous period";
  const percent = (current - previous) / previous;
  const change = new Intl.NumberFormat(undefined, { style: "percent", signDisplay: "exceptZero", maximumFractionDigits: 1 });
  return `${change.format(percent)} vs previous period`;
}

// Fetch account reports and render the date controls, summary metrics, charts, and recent activity.
export default function Dashboard() {
  const [range, setRange] = useState(() => makeRange(7));
  const [report, setReport] = useState(null);
  const [refresh, setRefresh] = useState(0);
  const [showKey, setShowKey] = useState(false);
  const [copyMessage, setCopyMessage] = useState("");
  const [activityFilter, setActivityFilter] = useState("");
  const [apiKey] = useState(() => localStorage.getItem("apiKey") || "");
  const navigate = useNavigate();
  const [signingOut, setSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState(false);

  const { startDate, endDate } = range;
  const validRange = startDate && endDate && startDate <= endDate && Date.parse(endDate) - Date.parse(startDate) < 366 * DAY_MS;
  // Only display a response for the current date range and manual refresh request.
  const reportKey = `${startDate}/${endDate}/${refresh}`;

  useEffect(() => {
    if (!validRange) return;
    const controller = new AbortController();
    let timer;

    async function load() {
      try {
        const { data } = await API.get("/reports", {
          params: { startDate, endDate },
          signal: controller.signal,
          timeout: 10_000,
        });
        if (!data?.success) throw new Error("Report unavailable");
        if (!controller.signal.aborted) {
          setReport({ key: reportKey, data: data.data, updatedAt: new Date(), error: false });
        }
      } catch {
        if (!controller.signal.aborted) {
          setReport((previous) => previous?.key === reportKey
            ? { ...previous, error: true }
            : { key: reportKey, error: true });
        }
      } finally {
        // Schedule the next poll after this request finishes so slow requests cannot overlap.
        if (!controller.signal.aborted) timer = setTimeout(load, 15_000);
      }
    }

    load();
    return () => {
      // Stop polling when the date range changes or the user leaves the page.
      controller.abort();
      clearTimeout(timer);
    };
  }, [startDate, endDate, reportKey, validRange]);

  async function signOut() {
    setSigningOut(true);
    setSignOutError(false);
    try {
      await endSession();
      navigate("/", { replace: true });
    } catch {
      setSignOutError(true);
      setSigningOut(false);
    }
  }

  // Copy the account's ingestion key and report whether the browser allowed clipboard access.
  async function copyKey() {
    try {
      await navigator.clipboard.writeText(apiKey);
      setCopyMessage("API key copied");
    } catch {
      setCopyMessage("Could not copy API key");
    }
  }

  const activeReport = validRange && report?.key === reportKey ? report : null;
  const summary = activeReport?.data?.summary;
  const charts = activeReport?.data?.charts;
  const recentEvents = activeReport?.data?.recentEvents ?? [];
  const filteredActivity = recentEvents.filter((event) =>
    event.eventType?.toLowerCase().includes(activityFilter.trim().toLowerCase())
  ).slice(0, 20);

  return (
    <main className="min-h-screen bg-slate-50 text-slate-900">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-4 py-4 sm:px-8">
          <div className="flex items-center gap-3 font-semibold">
            <span className="rounded-lg bg-indigo-600 p-2 text-white"><Activity size={19} aria-hidden="true" /></span>
            Analytics Dashboard
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {apiKey && (
              <div className="flex items-center gap-2 rounded-lg border border-slate-200 px-3 py-1.5 text-sm text-slate-600">
                <KeyRound size={15} aria-hidden="true" />
                <span className="max-w-36 truncate font-mono" title={showKey ? apiKey : undefined}>{showKey ? apiKey : "API key"}</span>
                <button type="button" className="p-1 hover:text-indigo-600" onClick={() => setShowKey(!showKey)} aria-label={showKey ? "Hide API key" : "Show API key"}>
                  {showKey ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
                <button type="button" className="p-1 hover:text-indigo-600" onClick={copyKey} aria-label="Copy API key"><Clipboard size={16} /></button>
                <span className="text-xs text-slate-500" role="status">{copyMessage}</span>
              </div>
            )}
            <button type="button" className={buttonStyle} disabled={signingOut} onClick={signOut}>
              <LogOut size={16} aria-hidden="true" /> {signingOut ? "Signing out…" : "Sign out"}
            </button>
            {signOutError && <p role="alert" className="text-sm text-red-700">Could not sign out. Try again.</p>}
          </div>
        </div>
      </header>

      <div className="mx-auto max-w-7xl space-y-6 px-4 py-8 sm:px-8">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-3xl font-semibold tracking-tight">Event overview</h1>
            <p className="mt-1 text-sm text-slate-500">
              {activeReport?.updatedAt ? `Updated ${eventTime.format(activeReport.updatedAt)} UTC` : "Report dates are in UTC"}
            </p>
          </div>
          <button type="button" className={buttonStyle} disabled={!validRange || !activeReport} onClick={() => setRefresh((value) => value + 1)}>
            <RefreshCw size={16} aria-hidden="true" /> Refresh
          </button>
        </div>

        <div className="flex flex-wrap items-end gap-4 rounded-xl border border-slate-200 bg-white p-4">
          <div className="flex flex-wrap gap-2" aria-label="Date range presets">
            {[7, 30, 90].map((days) => {
              const preset = makeRange(days);
              const selected = startDate === preset.startDate && endDate === preset.endDate;
              return (
                <button type="button" key={days} aria-pressed={selected} onClick={() => setRange(preset)}
                  className={selected ? "rounded-lg bg-indigo-50 px-3 py-2 text-sm font-semibold text-indigo-700" : buttonStyle}>
                  {days} days
                </button>
              );
            })}
          </div>
          <div className="flex flex-wrap items-end gap-3">
            <CalendarDays size={17} aria-hidden="true" className="mb-2.5 text-slate-500" />
            <label className="grid gap-1 text-xs font-medium text-slate-600">
              Start date
              <input className={buttonStyle} type="date" value={startDate} max={endDate || undefined}
                onChange={(event) => setRange({ ...range, startDate: event.target.value })} />
            </label>
            <label className="grid gap-1 text-xs font-medium text-slate-600">
              End date
              <input className={buttonStyle} type="date" value={endDate} min={startDate || undefined}
                onChange={(event) => setRange({ ...range, endDate: event.target.value })} />
            </label>
          </div>
        </div>

        {!validRange && <p role="alert" className="text-sm text-rose-700">Choose a valid date range of up to 366 days.</p>}
        {validRange && !activeReport && <p role="status" className="py-8 text-sm text-slate-600">Loading report…</p>}
        {activeReport?.error && (
          <p role="alert" className="rounded-lg bg-amber-50 p-4 text-sm text-amber-900">
            {summary ? "Refresh failed. Showing the last successful report." : "Could not load the report. Use Refresh to retry."}
          </p>
        )}

        {summary && (
          <>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
              <StatCard title="Events in range" value={summary.periodEvents} icon={BarChart3} color="bg-indigo-600"
                detail={describeChange(summary.periodEvents, summary.previousPeriodEvents)} />
              <StatCard title="Signup events in range" value={summary.periodSignups} icon={UserPlus} color="bg-teal-600" />
              <StatCard title="Unique visitors in range" value={summary.periodUniqueVisitors} icon={Users} color="bg-indigo-600"
                detail="From events with a visitor ID" />
              <StatCard title="Events today (UTC)" value={summary.eventsToday} icon={CalendarDays} color="bg-sky-600" />
              <StatCard title="All-time events" value={summary.totalEvents} icon={Activity} color="bg-violet-600" />
            </div>

            <AnalyticsChart chartData={charts} />

            <section className="rounded-xl border border-slate-200 bg-white p-5" aria-labelledby="activity-title">
              <div className="flex flex-wrap items-end justify-between gap-3">
                <div>
                  <h2 id="activity-title" className="font-semibold">Recent activity</h2>
                  <p className="mt-1 text-sm text-slate-500">Latest events across all dates · UTC</p>
                </div>
                <label className="grid gap-1 text-xs font-medium text-slate-600">
                  Filter recent events
                  <input className={buttonStyle} type="search" value={activityFilter} onChange={(event) => setActivityFilter(event.target.value)} placeholder="Search event type" />
                </label>
              </div>
              {filteredActivity.length ? (
                <ul className="mt-4 divide-y divide-slate-100 text-sm">
                  {filteredActivity.map((event) => (
                    <li key={event._id} className="flex flex-wrap items-center justify-between gap-2 py-3">
                      <span className="break-all font-medium">{event.eventType}</span>
                      {event.createdAt && <time dateTime={event.createdAt} className="text-slate-500">{eventTime.format(new Date(event.createdAt))}</time>}
                    </li>
                  ))}
                </ul>
              ) : <p className="py-6 text-sm text-slate-500">{recentEvents.length ? "No matching recent events." : "No events received yet."}</p>}
              {filteredActivity.length > 0 && <p className="mt-2 text-xs text-slate-500">Showing {number.format(filteredActivity.length)} events</p>}
            </section>
          </>
        )}
      </div>
    </main>
  );
}
