import { useState } from "react";
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

const number = new Intl.NumberFormat();
const shortDate = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", timeZone: "UTC" });

// Show the daily event series beside a ranked list of event types for the selected date range.
export default function AnalyticsChart({ chartData }) {
  const [selectedType, setSelectedType] = useState("");
  const ranked = Object.entries(chartData.eventDistribution ?? {}).sort(
    ([leftType, leftCount], [rightType, rightCount]) => rightCount - leftCount || leftType.localeCompare(rightType)
  );
  // A date change can remove the selected event type. In that case, show the all-events trend.
  const activeType = ranked.some(([type]) => type === selectedType) ? selectedType : "";
  // Use the per-day breakdown when an event type is selected. Display zero on days when it did not occur.
  const rows = chartData.labels.map((date, index) => ({
    date,
    count: activeType ? chartData.dailyEventBreakdown[index]?.[activeType] ?? 0 : chartData.events[index],
  }));
  const total = ranked.reduce((sum, [, count]) => sum + count, 0);

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
      <section className="min-w-0 rounded-xl border border-slate-200 bg-white p-5" aria-labelledby="trend-heading">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 id="trend-heading" className="font-semibold">Daily event trend</h2>
            <p className="mt-1 text-sm text-slate-500">Event counts by UTC day</p>
          </div>
          <label className="grid gap-1 text-xs font-medium text-slate-600">
            Event type
            <select className="max-w-56 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm" value={activeType}
              onChange={(event) => setSelectedType(event.target.value)}>
              <option value="">All events</option>
              {ranked.map(([type]) => <option key={type} value={type}>{type}</option>)}
            </select>
          </label>
        </div>
        {total ? (
          <div className="mt-6 h-64">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={rows} margin={{ right: 12 }}>
                <CartesianGrid vertical={false} stroke="#e2e8f0" />
                <XAxis dataKey="date" tickFormatter={(date) => shortDate.format(new Date(date))} minTickGap={24} tick={{ fontSize: 12 }} />
                <YAxis allowDecimals={false} tick={{ fontSize: 12 }} width={48} />
                <Tooltip labelFormatter={(date) => `${date} UTC`} />
                <Line type="linear" dataKey="count" name={activeType || "All events"} stroke="#4f46e5" strokeWidth={2.5}
                  dot={rows.length === 1} isAnimationActive={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        ) : <p className="grid h-64 place-items-center text-sm text-slate-500">No events in this date range.</p>}
      </section>

      <section className="rounded-xl border border-slate-200 bg-white p-5" aria-labelledby="top-heading">
        <h2 id="top-heading" className="font-semibold">Top events</h2>
        <p className="mt-1 text-sm text-slate-500">Select an event to see its daily trend</p>
        {total ? (
          <ol className="mt-4 space-y-1">
            {ranked.slice(0, 5).map(([type, count]) => (
              <li key={type}>
                <button type="button" onClick={() => setSelectedType(type === activeType ? "" : type)} aria-pressed={type === activeType}
                  className={`w-full rounded-lg p-2 text-left text-sm hover:bg-slate-50 ${type === activeType ? "bg-indigo-50" : ""}`}>
                  <span className="flex items-baseline justify-between gap-3">
                    <span className="truncate font-medium" title={type}>{type}</span>
                    <span className="shrink-0 tabular-nums text-slate-600">{number.format(count)} · {Math.round(count / total * 100)}%</span>
                  </span>
                  <span className="mt-2 block h-1.5 overflow-hidden rounded-full bg-slate-100" aria-hidden="true">
                    <span className="block h-full rounded-full bg-indigo-500" style={{ width: `${count / total * 100}%` }} />
                  </span>
                </button>
              </li>
            ))}
          </ol>
        ) : <p className="mt-6 text-sm text-slate-500">No event types to rank.</p>}
      </section>
    </div>
  );
}
