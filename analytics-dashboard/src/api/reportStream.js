import API from "./axios.js";

async function readStream(signal, onUpdate, onOpen) {
  const connection = new AbortController();
  let watchdog;
  const resetWatchdog = () => {
    clearTimeout(watchdog);
    watchdog = setTimeout(() => connection.abort(), 45_000);
  };

  try {
    resetWatchdog();
    // The fetch adapter exposes the response body incrementally and reuses bearer-token refresh.
    const { data, headers } = await API.get("/reports/stream", {
      adapter: "fetch",
      responseType: "stream",
      headers: { Accept: "text/event-stream" },
      signal: AbortSignal.any([signal, connection.signal]),
    });
    if (!headers.get("content-type")?.startsWith("text/event-stream")) {
      throw new Error("Live report stream unavailable");
    }
    const reader = data.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = "";
    while (true) {
      const { value, done } = await reader.read();
      if (done) return;
      resetWatchdog();
      buffer += value;
      let boundary = buffer.indexOf("\n\n");
      while (boundary !== -1) {
        const frame = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);
        if (frame === "data: report") {
          onOpen();
          onUpdate();
        }
        boundary = buffer.indexOf("\n\n");
      }
    }
  } finally {
    clearTimeout(watchdog);
    connection.abort();
  }
}

export async function watchReports(signal, onUpdate, onError) {
  let retryDelay = 1_000;
  while (!signal.aborted) {
    try {
      await readStream(signal, onUpdate, () => { retryDelay = 1_000; });
    } catch {
      if (!signal.aborted) onError();
    }
    if (signal.aborted) return;
    await new Promise((resolve) => {
      const retry = setTimeout(() => {
        signal.removeEventListener("abort", cancel);
        resolve();
      }, retryDelay);
      function cancel() {
        clearTimeout(retry);
        resolve();
      }
      signal.addEventListener("abort", cancel, { once: true });
    });
    retryDelay = Math.min(retryDelay * 2, 15_000);
  }
}
