import { lazy, Suspense, useEffect, useState } from "react";
import {
  Activity, ArrowDownRight, ArrowUpRight, BarChart3, CalendarDays, Check, ChevronRight,
  Clipboard, Eye, EyeOff, KeyRound, LayoutDashboard, LogOut, RefreshCw, Route, Search, UserPlus, Users,
} from "lucide-react";
import { useNavigate } from "react-router-dom";
import API, { endSession } from "../api/axios.js";
import { watchReports } from "../api/reportStream.js";
import StatCard from "../components/StatCard";
import EventTraces from "../components/EventTraces";

const AnalyticsChart = lazy(() => import("../components/AnalyticsChart"));

const DAY_MS = 86_400_000;
const dateLabel = (time) => new Date(time).toISOString().slice(0, 10);
const makeRange = (days) => {
  const now = Date.now();
  return { startDate: dateLabel(now - (days - 1) * DAY_MS), endDate: dateLabel(now) };
};
const eventTime = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" });
const dateRange = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
const percent = new Intl.NumberFormat(undefined, { style: "percent", signDisplay: "exceptZero", maximumFractionDigits: 1 });

function PeriodChange({ current, previous }) {
  if (!previous) return current ? "Up from 0 in the prior period" : "No events in the prior period";
  const change = (current - previous) / previous;
  return (
    <>
      <span className={`change ${change > 0 ? "change-up" : change < 0 ? "change-down" : ""}`}>
        {change > 0 && <ArrowUpRight size={13} />}{change < 0 && <ArrowDownRight size={13} />}
        {percent.format(change)}
      </span>
      <span> vs prior period</span>
    </>
  );
}

export default function Dashboard() {
  const [range, setRange] = useState(() => makeRange(7));
  const [report, setReport] = useState(null);
  const [refresh, setRefresh] = useState(0);
  const [showKey, setShowKey] = useState(false);
  const [copyMessage, setCopyMessage] = useState("");
  const [activityFilter, setActivityFilter] = useState("");
  const [apiKey] = useState(() => localStorage.getItem("apiKey") || "");
  const [signingOut, setSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState(false);
  const navigate = useNavigate();

  const { startDate, endDate } = range;
  const validRange = Boolean(startDate && endDate && startDate <= endDate && Date.parse(endDate) - Date.parse(startDate) < 366 * DAY_MS);
  const reportKey = `${startDate}/${endDate}`;

  useEffect(() => {
    if (!validRange) return;
    const controller = new AbortController();
    let loading = false;
    let pending = false;

    function showError() {
      if (!controller.signal.aborted) {
        setReport((previous) => previous?.key === reportKey
          ? { ...previous, refresh, error: true }
          : { key: reportKey, refresh, error: true });
      }
    }

    async function load() {
      pending = true;
      if (loading) return;
      loading = true;
      while (pending && !controller.signal.aborted) {
        pending = false;
        try {
          const { data } = await API.get("/reports", {
            params: { startDate, endDate },
            signal: controller.signal,
            timeout: 10_000,
          });
          if (!data?.success) throw new Error("Report unavailable");
          if (!controller.signal.aborted) {
            setReport({ key: reportKey, refresh, data: data.data, updatedAt: new Date(), error: false });
          }
        } catch {
          showError();
        }
      }
      loading = false;
    }

    watchReports(controller.signal, load, showError);
    return () => controller.abort();
  }, [startDate, endDate, reportKey, refresh, validRange]);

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

  async function copyKey() {
    try {
      await navigator.clipboard.writeText(apiKey);
      setCopyMessage("API key copied");
    } catch {
      setCopyMessage("Copy failed. Reveal the key to copy it manually.");
    }
  }

  const activeReport = validRange && report?.key === reportKey ? report : null;
  const refreshing = validRange && activeReport?.refresh !== refresh;
  const summary = activeReport?.data?.summary;
  const recentEvents = activeReport?.data?.recentEvents ?? [];
  const filteredActivity = recentEvents.filter((event) =>
    event.eventType?.toLowerCase().includes(activityFilter.trim().toLowerCase())
  ).slice(0, 20);

  return (
    <div className="workspace">
      <a className="skip-link" href="#overview">Skip to report</a>
      <aside className="rail">
        <a className="brand" href="#overview"><span className="brand-mark"><Activity size={21} /></span> Event Analytics</a>
        <nav className="rail-nav" aria-label="Dashboard sections">
          <a href="#overview"><LayoutDashboard size={17} /> Overview</a>
          <a href="#activity"><Activity size={17} /> Activity</a>
          <a href="#traces"><Route size={17} /> Event traces</a>
          {apiKey && <a href="#tracking"><KeyRound size={17} /> Tracking</a>}
        </nav>
        <button className="rail-signout" type="button" disabled={signingOut} onClick={signOut}>
          <LogOut size={17} /> {signingOut ? "Signing out…" : "Sign out"}
        </button>
        {signOutError && <p role="alert" className="rail-error">Could not sign out. Try again.</p>}
      </aside>

      <main className="report" id="overview">
        <div className="report-heading">
          <div>
            <h1>Event overview</h1>
            <p>{validRange ? dateRange.formatRange(new Date(startDate), new Date(endDate)) : "Choose a reporting period"} <span className="timezone">UTC</span></p>
          </div>
          <button className="control" type="button" disabled={!validRange || refreshing} onClick={() => setRefresh((value) => value + 1)}>
            <RefreshCw size={16} className={refreshing ? "spinner" : ""} /> {refreshing ? "Refreshing…" : "Refresh"}
          </button>
        </div>

        <div className="range-bar">
          <div className="segments" role="group" aria-label="Date range presets">
            {[7, 30, 90].map((days) => {
              const preset = makeRange(days);
              const selected = startDate === preset.startDate && endDate === preset.endDate;
              return <button type="button" key={days} aria-pressed={selected} onClick={() => setRange(preset)}>{days} days</button>;
            })}
          </div>
          <div className="dates">
            <CalendarDays size={17} aria-hidden="true" />
            <label><span>From</span><input type="date" value={startDate} max={endDate || undefined}
              onChange={(event) => setRange({ ...range, startDate: event.target.value })} /></label>
            <label><span>To</span><input type="date" value={endDate} min={startDate || undefined}
              onChange={(event) => setRange({ ...range, endDate: event.target.value })} /></label>
          </div>
        </div>

        {!validRange && <p role="alert" className="notice">Choose a valid date range of up to 366 days.</p>}
        {validRange && !activeReport && (
          <div role="status" className="metrics"><span className="sr-only">Loading report</span>
            {Array.from({ length: 5 }, (_, index) => <div className="panel metric-skeleton" key={index} aria-hidden="true" />)}
          </div>
        )}
        {activeReport?.error && <p role="alert" className="notice">{summary
          ? "Live updates are temporarily unavailable. Showing the last successful report."
          : "Could not load the report. Use Refresh to retry."}</p>}

        {summary && (
          <>
            <div className="metrics" aria-label="Event metrics">
              <StatCard title="Events in range" value={summary.periodEvents} icon={BarChart3} featured
                detail={<PeriodChange current={summary.periodEvents} previous={summary.previousPeriodEvents} />} />
              <StatCard title="Unique visitors" value={summary.periodUniqueVisitors} icon={Users} detail="With a visitor ID" />
              <StatCard title="Signup events" value={summary.periodSignups} icon={UserPlus} detail="Selected date range" />
              <StatCard title="Events today" value={summary.eventsToday} icon={CalendarDays} detail="Since midnight UTC" />
              <StatCard title="All-time events" value={summary.totalEvents} icon={Activity} detail="Across all dates" />
            </div>
            <Suspense fallback={<div className="panel chart-empty empty" role="status">Loading charts...</div>}>
              <AnalyticsChart chartData={activeReport.data.charts} />
            </Suspense>
          </>
        )}

        <section className="panel activity-panel" id="activity" aria-labelledby="activity-title">
          <div className="panel-heading">
            <div><h2 id="activity-title">Recent activity</h2><p>Latest events across all dates</p></div>
            <label className="search"><Search size={16} aria-hidden="true" /><span className="sr-only">Filter recent events</span>
              <input type="search" value={activityFilter} onChange={(event) => setActivityFilter(event.target.value)} placeholder="Search event type" />
            </label>
          </div>
          {filteredActivity.length > 0 ? (
            <table className="event-table">
              <thead><tr><th scope="col">Event type</th><th scope="col">Received (UTC)</th></tr></thead>
              <tbody>{filteredActivity.map((event) => (
                <tr key={event._id}>
                  <td><span className="event-name"><Activity size={15} aria-hidden="true" /> <span>{event.eventType}</span></span></td>
                  <td>{event.createdAt && <time dateTime={event.createdAt}>{eventTime.format(new Date(event.createdAt))}</time>}</td>
                </tr>
              ))}</tbody>
            </table>
          ) : <div className="empty"><Activity size={22} aria-hidden="true" /><p>{recentEvents.length
            ? "No matching recent events."
            : summary ? "No events received yet." : "Recent events appear when the report loads."}</p>
            {activityFilter && <button className="control" onClick={() => setActivityFilter("")}>Clear search</button>}
          </div>}
        </section>

        <EventTraces />

        {apiKey && (
          <section className="panel tracking-panel" id="tracking" aria-labelledby="tracking-title">
            <div className="panel-heading">
              <div><h2 id="tracking-title">Event tracking</h2><p>Use this API key on your server to send events.</p></div>
              <KeyRound size={19} aria-hidden="true" />
            </div>
            <div className="key-controls">
              <code>{showKey ? apiKey : "•••• •••• •••• ••••"}</code>
              <button className="control" type="button" aria-pressed={showKey} onClick={() => setShowKey(!showKey)}>
                {showKey ? <EyeOff size={16} /> : <Eye size={16} />} {showKey ? "Hide key" : "Reveal key"}
              </button>
              <button className="control" type="button" onClick={copyKey}>
                {copyMessage === "API key copied" ? <Check size={16} /> : <Clipboard size={16} />} Copy key
              </button>
            </div>
            <div className="tracking-footer"><code>POST /api/v1/analytics/track</code><ChevronRight size={14} /><code>x-api-key</code></div>
            <p className="copy-status" role="status">{copyMessage}</p>
          </section>
        )}
      </main>
    </div>
  );
}
