# 📊 Microservices-Based SaaS Analytics Dashboard

A microservices-based analytics platform for SaaS applications. It accepts analytics events through an API-key protected ingestion service, rate-limits requests with Redis, processes events asynchronously with RabbitMQ, stores data in MongoDB, and serves analytics to a React dashboard through a JWT-protected reporting service.

---

## Architecture

```
SaaS Client
    │
    │ x-api-key
    ▼
Ingestion Service
    │
    ├── Redis → API-key cache + rate limiting
    │
    ▼
RabbitMQ
    │
    ▼
Analytics Worker
    │
    ├── MongoDB → raw events + daily aggregations
    └── Redis → recent events cache

User Dashboard
    │
    │ JWT
    ▼
Report Service
    │
    ├── Redis
    └── MongoDB fallback
    │
    ▼
React + Vite Dashboard
```

---

## Services

| Service | Responsibility | Port |
|---|---|---|
<<<<<<< HEAD
| **analytics-dashboard** | React (Vite) frontend for signup/login and viewing analytics reports/charts | 5173 |
| **auth-service** | Handles signup, login, JWT access/refresh tokens, and issues per-user API keys | 5003 |
| **ingestion-service** | Receives incoming analytics events (authenticated via API key), rate-limits, and publishes them to RabbitMQ | 5001 |
| **analytics-service** | Background worker that consumes queued events and commits raw events and daily totals to MongoDB | — (no HTTP API) |
| **report-service** | Authenticated (JWT) API that serves summary stats, chart data, and recent events for the dashboard | 5004 |
| **MongoDB** | Primary data store (`analytics_db`) shared across services | 27017 (exposed on host as 27018) |
| **RabbitMQ** | Message broker connecting ingestion → analytics-service (includes management UI) | 5672, 15672 |
| **Redis** | API-key caching and rate limiting | 6379 |
| **RedisInsight** | Optional GUI for inspecting Redis data (dev/debug only) | 5540 |
=======
| **Auth Service** | Signup, login, JWT access/refresh tokens, API-key generation | 5003 |
| **Ingestion Service** | API-key validation, rate limiting, event ingestion, RabbitMQ publishing | 5001 |
| **Analytics Service** | RabbitMQ consumer, raw event storage, daily aggregation, Redis recent-event cache | Worker |
| **Report Service** | JWT-protected analytics/report API | 5004 |
| **React Dashboard** | Authentication and analytics visualization | 5173 |

**Infrastructure**

- **MongoDB** — durable storage for users, events, and daily aggregations
- **Redis** — API-key caching, rate limiting, recent-event caching
- **RabbitMQ** — asynchronous event processing
- **Docker Compose** — local service orchestration
>>>>>>> 043fc8b0e46af2bfe50544e90b44f73e71057f26

---

## Main Data Flow

<<<<<<< HEAD
1. User signs up / logs in via **auth-service** → receives a short-lived **access token** (15m), a **refresh token** (httpOnly cookie, 7d), and a permanent **API key**.
2. Client app sends analytics events to **ingestion-service** (`POST /api/v1/analytics/track`) using the `x-api-key` header.
3. Ingestion-service validates the key (Redis-cached, MongoDB fallback), rate-limits the request, and publishes the event to the `analytics_events` RabbitMQ queue.
4. **analytics-service** consumes the queue and commits the raw event and its account's daily aggregation in one MongoDB transaction.
5. Dashboard calls **report-service** (`GET /api/v1/reports`, JWT-protected) to fetch summary stats, chart-ready data, and recent events from MongoDB.

---

## Event delivery and visitor IDs

Send a stable `eventId` with `POST /api/v1/analytics/track` and reuse it when retrying the request. Ingestion generates an ID when it is omitted and returns it in the response. The API key supplies the account ID. An optional `visitorId` identifies a visitor within that account. Use the same visitor ID across that visitor's events. Both IDs can contain up to 128 letters, digits, underscores, colons, or hyphens and must start with a letter or digit.

```json
{
  "eventId": "evt_checkout_001",
  "visitorId": "visitor_42",
  "eventType": "checkout_started"
}
```

The worker commits the raw event and its daily rollup in one MongoDB transaction, then acknowledges RabbitMQ. The account and event ID form a unique key. Transient failures get up to three delayed retries. Invalid or exhausted deliveries go to `analytics_events.dead-letter` by default. Compose initializes MongoDB as a single-member development replica set using the existing volume. For a MongoDB client running on the host, connect at `mongodb://localhost:27018/analytics_db?directConnection=true`.

The dashboard counts distinct visitor IDs in the selected UTC date range. Events without a visitor ID still contribute to event counts.

Run the integration test against a test stack with `node --test tests/eventPipeline.e2e.test.mjs`. It creates two test accounts and verifies isolation, deduplication, and visitor counts. Set `TEST_RABBITMQ_URL` to the management URL to also test dead-letter routing. The default application ports are 5001, 5003, and 5004, and can be overridden using `TEST_INGESTION_URL`, `TEST_AUTH_URL`, and `TEST_REPORT_URL`.

## 🛠️ Tech Stack
=======
1. A SaaS application sends an event to `POST /api/v1/analytics/track` with an API key.
2. The ingestion service validates the key using Redis cache with MongoDB fallback.
3. Redis-backed rate limiting is applied.
4. The event is published to RabbitMQ and the API returns without waiting for background processing.
5. The analytics worker consumes the message.
6. The worker stores the raw event in MongoDB and updates the daily aggregation.
7. Recent events are maintained in Redis when the corresponding cache exists.
8. The dashboard calls the JWT-protected report service to fetch analytics.
9. Recent-event reads use Redis where available and MongoDB as the durable fallback.

---

## Authentication
>>>>>>> 043fc8b0e46af2bfe50544e90b44f73e71057f26

**Dashboard**

The Auth Service provides:

- User signup and login
- bcrypt password hashing
- Short-lived JWT access tokens
- Refresh tokens stored in an httpOnly cookie
- Refresh-token rotation
- Logout through refresh-token invalidation

**Event Ingestion**

Each user receives an API key in the form:

```
sk_<random-value>
```

The ingestion endpoint expects it in:

```
x-api-key: sk_...
```

JWT and API keys are used separately because dashboard sessions and machine-to-machine event ingestion have different authentication requirements.

---

## RabbitMQ Processing

- RabbitMQ separates the HTTP ingestion path from database and aggregation work.
- The analytics worker uses a durable queue and `prefetch(20)` to control the number of unacknowledged messages handled by a consumer.

**Current behavior:**

- Valid events are processed and acknowledged.
- Invalid messages are rejected without requeue in the current implementation.
- Failed-message handling can be extended with a Dead Letter Queue in a future production version.

---

## Redis Usage

Redis is used for three main purposes:

1. **API-key cache** — Reduces repeated MongoDB lookups during ingestion.
2. **Rate limiting** — Provides a shared store for rate-limit state across ingestion-service instances.
3. **Recent-event cache** — Recent user events are cached for faster report reads. The worker keeps up to 100 cached events and uses a 24-hour TTL once the cache exists.

---

## MongoDB Data

**Users**
Stores authentication-related information including email, hashed password, API key, and refresh token.

**Events**
Stores raw analytics events such as:
- `userId`
- `eventType`
- `metadata`
- `createdAt`

The `metadata` field is flexible to support different event types.

**Daily Aggregations**
Stores date-level analytics such as:
- Total events
- New users
- Event-type breakdown
- User IDs seen that day

> This is not a fully per-user pre-aggregation; detailed user/event analysis can be derived from the raw event collection.

---

## Report API

```
GET /api/v1/reports?startDate=YYYY-MM-DD&endDate=YYYY-MM-DD
```

**Authentication:**
```
Authorization: Bearer <access-token>
```

The report service returns dashboard-oriented summary metrics, chart data, and recent events. The React dashboard polls the report endpoint periodically to refresh displayed analytics.

---

## Frontend

Built with:

- React
- Vite
- React Router
- Axios
- Recharts
- Tailwind CSS

The frontend handles:

- Signup/login
- API-key display
- Dashboard analytics
- Recent activity
- Access-token attachment
- Automatic token refresh and retry after 401 responses

---

## API Endpoints

### Auth Service — `http://localhost:5003/api/auth`

| Method | Endpoint | Purpose |
|---|---|---|
| POST | `/signup` | Create user and issue credentials |
| POST | `/login` | Authenticate user |
| POST | `/refresh` | Rotate refresh token and issue new access token |
| POST | `/logout` | Invalidate refresh token |

### Ingestion Service — `http://localhost:5001/api/v1/analytics`

| Method | Endpoint | Auth | Purpose |
|---|---|---|---|
| POST | `/track` | `x-api-key` | Validate and enqueue analytics event |

### Report Service — `http://localhost:5004/api/v1`

| Method | Endpoint | Auth | Purpose |
|---|---|---|---|
| GET | `/reports?startDate=&endDate=` | JWT | Return analytics data |

---

## Example Event

```bash
curl -X POST http://localhost:5001/api/v1/analytics/track \
  -H "Content-Type: application/json" \
  -H "x-api-key: YOUR_API_KEY" \
  -d '{
    "eventType": "page_view",
    "userId": "USER_ID",
    "page": "/pricing",
    "source": "website"
  }'
```

---

## Project Structure

```
Microservices-Based-SaaS-Analytics-Dashboard/
├── analytics-dashboard/     # React + Vite frontend
├── auth-service/            # Authentication + API-key management
├── ingestion-service/       # Event ingestion + validation + rate limiting
├── analytics-service/       # RabbitMQ consumer / background worker
├── report-service/          # JWT-protected reporting API
├── docker-compose.yml
└── README.md
```

---

## Running with Docker

**Prerequisites:**

- Docker
- Docker Compose

**Start the stack:**

```bash
docker compose up --build
```

**Stop the stack:**

```bash
docker compose down
```

**Remove containers and volumes:**

```bash
docker compose down -v
```

> ⚠️ Set strong JWT secrets and other environment variables before using the project outside a local development environment. Do not commit real secrets to Git.

---

## Key Design Decisions

- **Microservices** — separates authentication, ingestion, processing, and reporting so they can evolve and scale independently.
- **RabbitMQ** — keeps event ingestion fast and decouples request handling from background processing.
- **Redis** — provides low-latency caching and shared rate-limit state.
- **MongoDB** — fits flexible analytics-event metadata and provides durable storage for raw events and aggregations.
- **JWT + API keys** — separates interactive dashboard authentication from machine-to-machine event ingestion.

---

## Current Limitations / Future Improvements

The current project can be extended with:

- Dead Letter Queue for failed messages
- Event idempotency / deduplication
- Centralized secret management
- Automated tests and CI/CD
- Centralized logging and monitoring
- API gateway / reverse proxy
- More granular aggregates such as date + userId when per-user pre-aggregation is required

---

## License

No explicit open-source license is currently included in the repository.
