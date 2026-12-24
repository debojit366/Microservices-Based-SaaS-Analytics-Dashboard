#!/bin/sh
set -eu

: "${MONGO_URI:?Set MONGO_URI}"
: "${RABBITMQ_URL:?Set RABBITMQ_URL}"
: "${REDIS_URL:?Set REDIS_URL}"
: "${JWT_ACCESS_SECRET:?Set JWT_ACCESS_SECRET}"
: "${JWT_REFRESH_SECRET:?Set JWT_REFRESH_SECRET}"
export RATE_LIMIT_BY_ACCOUNT=1
export AUTH_BEHIND_CADDY=1

(cd auth-service && PORT=5003 exec node server.js) &
auth_pid=$!
(cd ingestion-service && PORT=5001 exec node server.js) &
ingestion_pid=$!
(cd analytics-service && exec node worker.js) &
worker_pid=$!
(cd report-service && PORT=5004 exec node server.js) &
report_pid=$!
caddy run --config /etc/caddy/Caddyfile --adapter caddyfile &
caddy_pid=$!

stop() {
    kill "$auth_pid" "$ingestion_pid" "$worker_pid" "$report_pid" "$caddy_pid" 2>/dev/null || true
    wait
}
trap 'stop; exit 0' TERM INT
wait -n "$auth_pid" "$ingestion_pid" "$worker_pid" "$report_pid" "$caddy_pid" || true
stop
exit 1
