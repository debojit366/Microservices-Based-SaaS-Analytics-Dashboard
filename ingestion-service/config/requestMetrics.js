const metric = 'ingestion_track_request_duration_seconds';
const bucketBounds = [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10];

export function createTrackDurationMetrics(route) {
    const histograms = new Map();

    function measure(req, res, next) {
        const startedAt = performance.now();
        const path = req.path.toLowerCase();
        if (req.method === 'POST' && (path === route || path === `${route}/`)) {
            res.once('finish', () => {
                const duration = (performance.now() - startedAt) / 1000;
                const status = res.statusCode;
                if (!histograms.has(status)) {
                    histograms.set(status, { count: 0, sum: 0, buckets: bucketBounds.map(() => 0) });
                }
                const histogram = histograms.get(status);
                const bucket = bucketBounds.findIndex((bound) => duration <= bound);
                if (bucket !== -1) histogram.buckets[bucket]++;
                histogram.count++;
                histogram.sum += duration;
            });
        }
        next();
    }

    function scrape(_req, res) {
        const lines = [
            `# HELP ${metric} Server-side duration of completed ingestion tracking requests in seconds.`,
            `# TYPE ${metric} histogram`,
        ];
        for (const [status, { buckets, count, sum }] of histograms) {
            const labels = `method="POST",route="${route}",status="${status}"`;
            let cumulative = 0;
            for (const [index, bound] of bucketBounds.entries()) {
                cumulative += buckets[index];
                lines.push(`${metric}_bucket{${labels},le="${bound}"} ${cumulative}`);
            }
            lines.push(`${metric}_bucket{${labels},le="+Inf"} ${count}`);
            lines.push(`${metric}_sum{${labels}} ${sum}`);
            lines.push(`${metric}_count{${labels}} ${count}`);
        }
        res.set('Content-Type', 'text/plain; version=0.0.4; charset=utf-8').end(`${lines.join('\n')}\n`);
    }

    return { measure, scrape };
}
