import { useId, useState } from "react";
import { Activity, BarChart3 } from "lucide-react";
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

const number = new Intl.NumberFormat();
const shortDate = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", timeZone: "UTC" });

export default function AnalyticsChart({ chartData }) {
  const [selectedType, setSelectedType] = useState("");
  const fillId = useId();
  const ranked = Object.entries(chartData.eventDistribution ?? {}).sort(
    ([leftType, leftCount], [rightType, rightCount]) => rightCount - leftCount || leftType.localeCompare(rightType)
  );
  const activeType = ranked.some(([type]) => type === selectedType) ? selectedType : "";
  const rows = chartData.labels.map((date, index) => ({
    date,
    count: activeType ? chartData.dailyEventBreakdown[index]?.[activeType] ?? 0 : chartData.events[index],
  }));
  const total = ranked.reduce((sum, [, count]) => sum + count, 0);

  return (
    <div className="chart-grid">
      <section className="panel chart-panel" aria-labelledby="trend-heading">
        <div className="panel-heading">
          <div><h2 id="trend-heading">Event trend</h2><p>Daily event counts</p></div>
          <select className="control" aria-label="Trend event type" value={activeType} onChange={(event) => setSelectedType(event.target.value)}>
            <option value="">All events</option>
            {ranked.map(([type]) => <option key={type} value={type}>{type}</option>)}
          </select>
        </div>
        {total ? (
          <div className="trend">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={rows} margin={{ top: 14, right: 16, bottom: 0, left: 0 }}>
                <defs>
                  <linearGradient id={fillId} x1="0" x2="0" y1="0" y2="1">
                    <stop offset="0%" stopColor="#399570" stopOpacity={0.24} />
                    <stop offset="100%" stopColor="#399570" stopOpacity={0.02} />
                  </linearGradient>
                </defs>
                <CartesianGrid vertical={false} stroke="#e7ebe5" strokeDasharray="4 4" />
                <XAxis axisLine={false} tickLine={false} tickMargin={9} dataKey="date"
                  tickFormatter={(date) => shortDate.format(new Date(date))} minTickGap={22} tick={{ fontSize: 11, fill: "#56675d" }} />
                <YAxis axisLine={false} tickLine={false} tickMargin={6} allowDecimals={false}
                  tick={{ fontSize: 11, fill: "#56675d" }} width={46} tickFormatter={(value) => Intl.NumberFormat(undefined, { notation: "compact" }).format(value)} />
                <Tooltip labelFormatter={(date) => `${date} UTC`} formatter={(value) => number.format(value)}
                  contentStyle={{ borderRadius: 12, border: "1px solid #dde6dd", boxShadow: "0 8px 30px #16362714" }} />
                <Area type="linear" dataKey="count" name={activeType || "All events"} stroke="#287857" strokeWidth={2.5}
                  fill={`url(#${fillId})`} dot={rows.length === 1} activeDot={{ r: 5 }} isAnimationActive={false} />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        ) : <div className="empty chart-empty"><Activity size={24} /><p>No events in this date range.</p></div>}
      </section>

      <section className="panel chart-panel" aria-labelledby="top-heading">
        <div className="panel-heading"><div><h2 id="top-heading">Top event types</h2><p>Select a type to see its trend</p></div></div>
        {total ? (
          <ol className="ranked-events">
            {ranked.slice(0, 5).map(([type, count]) => (
              <li key={type}>
                <button type="button" aria-pressed={type === activeType} onClick={() => setSelectedType(type === activeType ? "" : type)}>
                  <span className="rank-label"><span title={type}>{type}</span><span>{number.format(count)} <small>{Math.round(count / total * 100)}%</small></span></span>
                  <span className="rank-track" aria-hidden="true"><span style={{ width: `${count / total * 100}%` }} /></span>
                </button>
              </li>
            ))}
          </ol>
        ) : <div className="empty chart-empty"><BarChart3 size={24} /><p>No event types to rank.</p></div>}
      </section>
    </div>
  );
}
