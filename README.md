# SaaS Analytics Dashboard

Collect events from a SaaS application, process them in the background, and view account-specific analytics in a React dashboard. The dashboard shows event totals, period comparisons, trends by event type, unique visitors, and recent activity.

## Run locally

Use Docker with Docker Compose. Before starting, set `JWT_ACCESS_SECRET` and `JWT_REFRESH_SECRET` in your environment or in a local `.env` file at the project root. Generate a different random value for each secret, for example by running `node -p "require('node:crypto').randomBytes(32).toString('hex')"` twice.

From the project root, run this command.

```sh
docker compose up -d --build
```

Open [the dashboard](http://localhost:5173), sign up, and copy your API key from the header. Compose initializes MongoDB as a single-member replica set so the worker can use transactions. The first worker startup also rebuilds historical daily totals if the migration is pending.

Ingestion allows 1,200 requests per minute per account in Compose and on Render. Set `INGESTION_RATE_LIMIT_PER_MINUTE` to a positive integer to change the limit. Compose can use IP-based limits by setting `RATE_LIMIT_BY_ACCOUNT=0`.

Over a 15-minute window, signup allows 20 attempts per client IP. Login allows 60 attempts per client IP and 10 attempts per email address. These limits are shared through Redis.

The APIs and worker write JSON logs to stdout. Follow them with `docker compose logs -f auth-service ingestion-service analytics-service report-service`. Set `LOG_LEVEL=debug` in Compose or Render to include successful event processing. Match the `X-Request-Id` response header to the API log and the `requestId` field in the worker log to trace an event. HTTP logs omit headers, query strings, and bodies. Use `docker compose down` to stop the stack and keep the database volume.

### Ingestion request duration

Scrape `/metrics` on each ingestion instance. Compose exposes it at `http://localhost:5001/metrics`. The histogram records server-side seconds for completed `POST /api/v1/analytics/track` responses, grouped by HTTP status. To get P95 in seconds by status across instances, use PromQL.

```promql
histogram_quantile(0.95,
  sum by (le, status) (rate(ingestion_track_request_duration_seconds_bucket[5m]))
)
```

For centralized Pino logs, calculate P95 of `responseTime` in milliseconds by `res.statusCode`. For example, in PostgreSQL with `pino_logs(logged_at, entry)` and a JSON entry column, select completion logs for `POST /track` as follows.

```sql
SELECT (entry->'res'->>'statusCode')::int AS status,
       percentile_cont(0.95) WITHIN GROUP (
         ORDER BY (entry->>'responseTime')::double precision
       ) AS p95_ms
FROM pino_logs
WHERE logged_at >= now() - interval '5 minutes'
  AND entry->>'name' = 'ingestion-service'
  AND entry->>'method' = 'POST'
  AND entry->>'route' = '/track'
  AND entry->>'responseTime' IS NOT NULL
GROUP BY 1
ORDER BY 1;
```

The log query covers requests that reached Express routing. For public-facing latency, collect total request duration at the edge proxy or measure request start through response receipt in the calling client.

### Worker throughput

Scrape `/metrics` on each analytics worker. Compose exposes it at `http://localhost:5002/metrics`. The `analytics_processing_events_total` counter has one series per outcome. `stored` increments after a new MongoDB transaction commits, `duplicate` increments when the worker skips an already committed event, and `retry` increments when RabbitMQ confirms a copy on the retry queue. The worker logs `status` and the matching cumulative `outcomeCount` at debug level for `stored` and `duplicate` and at warn level for `retry`.

Calculate committed events per second across workers with PromQL.

```promql
sum(rate(analytics_processing_events_total{outcome="stored"}[5m]))
```

## Deploy the backend

Use the [Render Blueprint](render.yaml) to deploy one free web service for the APIs and worker and a free internal Key Value instance for the API-key cache and rate limits. The web service sleeps after 15 minutes without inbound traffic, which also pauses the worker until the next request.

1. Create a MongoDB Atlas free cluster and a CloudAMQP Little Lemur RabbitMQ instance. Give the Atlas database user `readWrite` access to `analytics_db` and allow the Render service's outbound addresses in Atlas.
2. Connect this repository to a new Blueprint in Render. Provide `MONGO_URI` including the `/analytics_db` database and `RABBITMQ_URL` using the CloudAMQP `amqps://` connection URL. Render generates the JWT secrets and configures the Redis connection.
3. In the Vercel project, use `analytics-dashboard` as the project root. If deploying to a new Render service, update the API destinations in `analytics-dashboard/vercel.json` to its HTTPS origin and redeploy. The dashboard sends sign-in and report requests through Vercel rewrites. Send tracking requests directly to the Render backend at `/api/v1/analytics/track`.

## Send your first event

In PowerShell, replace `YOUR_API_KEY` with the key from the dashboard.

```powershell
$headers = @{ 'x-api-key' = 'YOUR_API_KEY' }
$event = @{
    eventId = [guid]::NewGuid().ToString()
    visitorId = 'visitor_42'
    eventType = 'page_view'
    page = '/pricing'
} | ConvertTo-Json

Invoke-RestMethod -Method Post `
    -Uri 'http://localhost:5001/api/v1/analytics/track' `
    -Headers $headers -ContentType 'application/json' -Body $event
```

The API returns HTTP `202` with the event ID after RabbitMQ confirms the publish. The worker updates MongoDB in the background. Once the write commits, the dashboard refreshes **Recent activity** and the report automatically.

| Field | Purpose |
| --- | --- |
| `eventType` | Required event name, such as `page_view` or `checkout_started`. |
| `eventId` | Identifies one event within the account. The ingestion service generates it if you omit it. Supply and reuse your own ID when retrying an HTTP request. |
| `visitorId` | Optional ID chosen by the tracked app. Reuse it across events from the same visitor. |
| `timestamp` | Optional event time, preferably an ISO 8601 UTC string. Ingestion supplies the current time when omitted. |
| Other fields | Saved as event metadata. |

Event and visitor IDs may contain up to 128 letters, digits, underscores, colons, or hyphens and must start with a letter or digit. The API key supplies the account's `userId`. In a tracked application, send events from your server so the API key stays there.

## Follow an event through the code

```mermaid
flowchart LR
    App[Tracked app] --> Ingestion[Ingestion service]
    Ingestion --> Redis[(Redis)]
    Ingestion --> Queue[RabbitMQ]
    Queue --> Worker[Analytics worker]
    Worker --> Mongo[(MongoDB)]
    UI[React dashboard] --> Auth[Auth service]
    Auth --> Mongo
    UI --> Reports[Report service]
    Reports --> Mongo
```

1. [`verifyApiKey.js`](ingestion-service/middleware/verifyApiKey.js) resolves the account from the API key. It checks Redis first and falls back to MongoDB. The ingestion route then applies a Redis-backed rate limit.
2. [`eventController.js`](ingestion-service/controllers/eventController.js) validates event fields and passes the payload to [`eventPublisher.js`](ingestion-service/config/eventPublisher.js), which waits for RabbitMQ to confirm the publish.
3. [`eventConsumer.js`](analytics-service/consumer/eventConsumer.js) reads from `analytics_events` and calls [`eventPersistenceService.js`](analytics-service/services/eventPersistenceService.js). Both MongoDB writes share one transaction. The unique `(userId, eventId)` index keeps duplicate deliveries from incrementing the rollup again.
4. After the transaction commits, the worker acknowledges the delivery. A failed write gets up to three delayed retries through `analytics_events.retry`. An invalid message or a failure after the last retry goes to `analytics_events.dead-letter`.
5. [`reportService.js`](report-service/services/reportService.js) uses the account ID from the verified access token to query MongoDB. [`Dashboard.jsx`](analytics-dashboard/src/pages/Dashboard.jsx) opens an authenticated server-sent events stream. A MongoDB change stream signals the report API after an event commits, and the API notifies connected dashboards for that account. The dashboard fetches a fresh report on connect, reconnect, or notification and renders it using React and Recharts.

## Inspect event traces

Open **Event traces** in the dashboard to see the latest 50 matching tracking requests from the past seven days. Expand a row for the request ID, initial queue wait (publish start to worker receipt), latest processing time, request-to-first-commit latency, and retry or failure details. Duplicate attempts show their check time separately. Filter by status to find queue publish failures and dead-lettered events.

`GET /api/v1/event-recovery` requires an account access token. It reports `failed`, `recovered`, and `recoveryRate` for the rolling seven days ending at `asOf`. Each account and event ID counts once if a publish failure, automatic retry, or dead-letter failure occurred in the window. Recovery requires a new committed store at or after that event's first failure in the window. A duplicate replay alone contributes no recovery. The rate is a fraction, or `null` for an empty cohort. The report uses outcomes captured after rollout.

The dead-letter replay command prints a fresh `replayId` for each confirmed requeue. Worker traces carry the replay ID through automatic retries and record terminal replay outcomes as `stored`, `duplicate`, or `failed`.

Stored outcomes are written in the same MongoDB transaction as the event. Failure tracking writes are best effort so a MongoDB outage can leave gaps in the recovery cohort. The services log those write failures.

The worker's `/metrics` endpoint exposes `analytics_event_processing_latency_seconds`, a histogram from ingestion request receipt to the worker's first MongoDB commit confirmation. The same two server timestamps drive the dashboard. Keep ingestion and worker clocks synchronized with NTP. Requests without a server receipt timestamp and durations that are negative due to clock skew have no latency sample.

Tracing starts with new, validated tracking requests. Filter by event ID to see multiple client requests for the same event and compare their request traces. Rows are account-scoped and expire after seven days.

## Recover a failed event

After fixing a database or worker issue, inspect the failed deliveries from the project root.

```sh
docker compose exec analytics-service npm run dead-letters -- inspect --limit 10
```

Copy the `userId` and `eventId` from the row marked `persistence-error`, then replay that event.

```sh
docker compose exec analytics-service npm run dead-letters -- replay --user-id ACCOUNT_ID --event-id EVENT_ID
```

The command searches the first 25 available messages by default. Use `--limit` to scan a larger batch. Inspection returns the messages to the dead-letter queue. Replay preserves the account, event ID, and timestamp, resets the retry count, and removes the original only after RabbitMQ confirms it reached the main queue. Use the dashboard report to verify the worker processed the replay. Messages marked `invalid-event` remain available for investigation.

## What MongoDB stores

| Data | How it is used |
| --- | --- |
| `users` | Account credentials, password hash, API key, and refresh token. |
| `events` | One raw event with its account ID, event ID, optional visitor ID, event type, timestamp, and metadata. Reports use these records for recent activity and distinct visitor counts. |
| `userdailyaggregations` | One document per account and UTC day. Contains event totals, signup event counts, and counts by event type. |
| `migrations` | Tracks completed migrations so the worker can skip a finished history rebuild. |

[`backfillDailyAggregations.js`](analytics-service/config/backfillDailyAggregations.js) rebuilds earlier daily totals from the stored raw events. [`DailyAggregation.js`](analytics-service/models/DailyAggregation.js) increments one account's daily totals as new events arrive.

A visitor who sends three events with the same visitor ID counts as **one unique visitor** across the selected report range. Events without a visitor ID still count toward event totals. The report compares the selected UTC range with the immediately preceding range of the same length and fills missing chart dates with zeros. Recent activity shows the latest account events across all dates.

## Services and endpoints

| Service | Host address | What it does |
| --- | --- | --- |
| Dashboard | [localhost:5173](http://localhost:5173) | Signup, sign-in, filters, charts, and recent activity. |
| Auth service | `localhost:5003` | Issues API keys and access tokens. Uses an HTTP-only cookie for refresh tokens. |
| Ingestion service | `localhost:5001` | Validates the API key and publishes tracked events. |
| Analytics worker | Runs in Compose | Processes RabbitMQ deliveries and writes MongoDB records. |
| Report service | `localhost:5004` | Serves JWT-protected account reports. |
| MongoDB | `localhost:27018` | Stores accounts, events, and daily totals. Use `mongodb://localhost:27018/analytics_db?directConnection=true` from the host. |
| RabbitMQ | `localhost:5672`, [management UI](http://localhost:15672) | Main, retry, and dead-letter queues. |
| Redis | `localhost:6379`, [RedisInsight](http://localhost:5540) | API-key cache and shared rate-limit counters. |

| Method | Path | Credentials |
| --- | --- | --- |
| POST | `/api/auth/signup`, `/api/auth/login` | Email and password |
| POST | `/api/auth/refresh`, `/api/auth/logout` | Refresh cookie |
| POST | `/api/v1/analytics/track` | `x-api-key` header |
| GET | `/api/v1/reports/stream` | `Authorization: Bearer <access-token>` |
| GET | `/api/v1/reports?startDate=YYYY-MM-DD&endDate=YYYY-MM-DD` | `Authorization: Bearer <access-token>` |

## Run checks

Use Node.js 22 or later. Run the integration tests against a dedicated stack with one worker so counter deltas reflect the test traffic. Install the worker and frontend dependencies before running their checks.

```sh
npm --prefix analytics-service test
node --test tests/eventPipeline.e2e.test.mjs
npm --prefix analytics-dashboard ci
npm --prefix analytics-dashboard run lint
npm --prefix analytics-dashboard run build
```

The integration tests check account isolation, visitor totals, report notifications, and the `stored` and `duplicate` counters. Set `TEST_RABBITMQ_URL` to the management URL to include the retry and dead-letter tests. Also set `TEST_AMQP_URL` to the broker connection URL to run the recovery test with the replay command. Optional overrides are `TEST_AUTH_URL`, `TEST_INGESTION_URL`, `TEST_REPORT_URL`, `TEST_METRICS_URL`, `TEST_QUEUE_NAME`, and `TEST_RABBITMQ_CREDENTIALS` in `user:password` format.

## License

No explicit open-source license is currently included in the repository.
