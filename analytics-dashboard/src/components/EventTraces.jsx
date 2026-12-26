import { useEffect, useState } from "react";
import { ChevronDown, RefreshCw, Route } from "lucide-react";
import API from "../api/axios.js";

const labels = {
  accepted: "Accepted", queued: "Queued", processing: "Processing", stored: "Stored", duplicate: "Duplicate",
  retrying: "Retry scheduled", dead_lettered: "Dead-lettered", publish_failed: "Publish failed",
};
const reasons = { "invalid-event": "Invalid event payload", "persistence-error": "Could not store the event" };
const clock = new Intl.DateTimeFormat(undefined, { dateStyle: "short", timeStyle: "medium", timeZone: "UTC" });

function duration(ms) {
  if (ms == null) return "—";
  return ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(2)} s`;
}

function elapsed(start, end) {
  if (!start || !end) return null;
  const value = Date.parse(end) - Date.parse(start);
  return Number.isFinite(value) && value >= 0 ? value : null;
}

function TraceRow({ trace }) {
  const attempts = trace.attempts ?? [];
  const latest = attempts.at(-1);
  const queueWait = attempts[0]?.attempt === 1 || (!attempts.length && trace.status === "processing")
    ? elapsed(trace.publishStartedAt, attempts[0]?.startedAt ?? trace.processingStartedAt)
    : null;
  const endToEnd = elapsed(trace.serverReceivedAt, trace.firstCommittedAt);
  const latestWasDuplicate = latest?.status === "duplicate";
  const receivedAt = trace.serverReceivedAt ?? trace.acceptedAt;
  const summaryTiming = endToEnd != null ? "to commit" : latestWasDuplicate ? "duplicate check" : "processing";
  const failed = ["dead_lettered", "publish_failed"].includes(trace.status);
  return (
    <details className="trace-row">
      <summary>
        <span className="trace-name"><strong>{trace.eventType}</strong><code>{trace.eventId}</code></span>
        <span className={`trace-status ${failed ? "trace-failed" : trace.status === "retrying" ? "trace-retrying" : ""}`}>{labels[trace.status]}</span>
        <span className="trace-duration">{duration(endToEnd ?? latest?.processingMs)} <small>{(endToEnd != null || latest?.processingMs != null) && summaryTiming}</small></span>
        <ChevronDown size={15} className="trace-chevron" aria-hidden="true" />
      </summary>
      <div className="trace-detail">
        <dl>
          <div><dt>Initial queue wait</dt><dd>{duration(queueWait)}</dd></div>
          <div><dt>{latestWasDuplicate ? "Duplicate check time" : "Latest processing time"}</dt><dd>{duration(latest?.processingMs)}</dd></div>
          <div><dt>Request to first commit</dt><dd>{duration(endToEnd)}</dd></div>
          {trace.firstCommittedAt && <div><dt>First commit confirmed</dt><dd><time>{clock.format(new Date(trace.firstCommittedAt))} UTC</time></dd></div>}
          <div><dt>Request ID</dt><dd><code>{trace._id}</code></dd></div>
        </dl>
        <ol>
          <li>{trace.serverReceivedAt ? "Request received" : "Accepted"} <time>{clock.format(new Date(receivedAt))} UTC</time></li>
          {trace.queuedAt && <li>Broker confirmed <time>{clock.format(new Date(trace.queuedAt))} UTC</time></li>}
          {trace.publishFailedAt && <li>Queue publish failed <time>{clock.format(new Date(trace.publishFailedAt))} UTC</time></li>}
          {attempts.map((item, index) => (
            <li key={index}>
              Attempt {item.attempt} · {labels[item.status]} {item.reason && `· ${reasons[item.reason]}`}
              <time>{clock.format(new Date(item.finishedAt))} UTC</time>
            </li>
          ))}
          {trace.status === "processing" && <li>Processing <time>{clock.format(new Date(trace.processingStartedAt))} UTC</time></li>}
        </ol>
      </div>
    </details>
  );
}

export default function EventTraces() {
  const [status, setStatus] = useState("");
  const [reload, setReload] = useState(0);
  const [eventInput, setEventInput] = useState("");
  const [eventId, setEventId] = useState("");
  const filter = `${status}/${eventId}`;
  const [result, setResult] = useState(null);
  const active = result?.filter === filter ? result : null;

  useEffect(() => {
    const controller = new AbortController();
    let timer;
    async function load() {
      try {
        const { data } = await API.get("/event-traces", {
          params: { status: status || undefined, eventId: eventId || undefined }, signal: controller.signal, timeout: 10_000,
        });
        if (!data?.success) throw new Error("Trace report unavailable");
        if (!controller.signal.aborted) setResult({ filter, traces: data.data });
      } catch {
        if (!controller.signal.aborted) {
          setResult((previous) => ({ filter: status, error: true, traces: previous?.filter === filter ? previous.traces : [] }));
        }
      } finally {
        if (!controller.signal.aborted) timer = setTimeout(load, 15_000);
      }
    }
    load();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [status, eventId, filter, reload]);

  return (
    <section className="panel activity-panel" id="traces" aria-labelledby="traces-title">
      <div className="panel-heading">
        <div><h2 id="traces-title">Event traces</h2><p>Latest 50 matching requests · Last 7 days</p></div>
        <div className="trace-controls">
          <form className="trace-controls" onSubmit={(event) => { event.preventDefault(); setEventId(eventInput.trim()); }}>
            <label className="search"><span className="sr-only">Event ID</span><input type="search" value={eventInput} onChange={(event) => { setEventInput(event.target.value); if (!event.target.value) setEventId(""); }} placeholder="Filter by event ID" /></label>
            <button className="control" type="submit">Find</button>
          </form>
          <select className="control" aria-label="Trace status" value={status} onChange={(event) => setStatus(event.target.value)}>
            <option value="">All statuses</option>
            <option value="failed">All failures</option>
            {Object.entries(labels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
          <button className="control" type="button" onClick={() => setReload((value) => value + 1)} aria-label="Refresh event traces"><RefreshCw size={16} /></button>
        </div>
      </div>
      {active?.error && <p className="notice" role="alert">Could not refresh event traces.</p>}
      {!active && <p className="empty" role="status">Loading event traces…</p>}
      {active?.traces.length > 0 && <div className="trace-list">{active.traces.map((trace) => <TraceRow key={trace._id} trace={trace} />)}</div>}
      {active && !active.error && !active.traces.length && <div className="empty"><Route size={20} /><p>{status || eventId ? "No traces match these filters." : "New tracking requests will appear here."}</p></div>}
    </section>
  );
}
