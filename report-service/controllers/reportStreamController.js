import { logger } from "../config/logger.js";
import Event from "../models/Event.js";

const subscribers = new Map();
let watcher;

async function watchEvents(ready) {
  let stream;
  try {
    stream = Event.db.db.collection(Event.collection.name).watch(
      [{ $match: { operationType: "insert" } }],
      { maxAwaitTimeMS: 1_000 },
    );
    // Open the cursor before clients fetch their initial report.
    const first = await stream.tryNext();
    function notify(change) {
      const account = String(change.fullDocument.userId);
      for (const client of subscribers.get(account) ?? []) client.update();
    }
    ready.resolve();
    if (first) notify(first);
    for await (const change of stream) notify(change);
  } catch (error) {
    logger.error({ err: error }, "Report change stream failed");
    ready.reject(error);
  } finally {
    watcher = undefined;
    for (const clients of subscribers.values()) {
      for (const client of clients) client.close();
    }
    await stream?.close().catch((error) => logger.warn({ err: error }, "Could not close change stream"));
  }
}

export async function streamReports(req, res) {
  const account = String(req.user.id || req.user._id || req.user.userId);
  let activeWatcher = watcher;
  if (!activeWatcher) {
    const ready = Promise.withResolvers();
    watcher = activeWatcher = ready.promise;
    void watchEvents(ready);
  }
  try {
    await activeWatcher;
    if (watcher !== activeWatcher) throw new Error("Live report stream closed");
  } catch {
    if (!res.destroyed) res.status(503).json({ message: "Live reports are temporarily unavailable." });
    return;
  }
  if (res.destroyed) return;

  const lifetime = Math.min(900_000, req.user.exp * 1_000 - Date.now());
  if (lifetime <= 0) return res.sendStatus(401);

  res.set({
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-store, no-transform",
    "X-Accel-Buffering": "no",
  });
  res.flushHeaders();

  let updateTimer;
  let day = new Date().toISOString().slice(0, 10);
  const write = (frame) => {
    if (!res.destroyed && !res.writableEnded && !res.write(frame)) res.destroy();
  };
  const client = {
    update() {
      if (updateTimer) return;
      updateTimer = setTimeout(() => {
        updateTimer = undefined;
        write("data: report\n\n");
      }, 250);
    },
    close: () => res.end(),
  };
  const clients = subscribers.get(account) ?? new Set();
  clients.add(client);
  subscribers.set(account, clients);

  const heartbeat = setInterval(() => {
    write(": heartbeat\n\n");
    const today = new Date().toISOString().slice(0, 10);
    if (day !== today) {
      day = today;
      client.update();
    }
  }, 15_000);
  const expiry = setTimeout(client.close, Number.isFinite(lifetime) ? lifetime : 900_000);
  res.once("close", () => {
    clearInterval(heartbeat);
    clearTimeout(expiry);
    clearTimeout(updateTimer);
    clients.delete(client);
    if (!clients.size) subscribers.delete(account);
  });
  write("data: report\n\n");
}
