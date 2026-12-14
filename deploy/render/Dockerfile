FROM caddy:2-alpine AS caddy

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production NODE_OPTIONS=--max-old-space-size=80

COPY --from=caddy /usr/bin/caddy /usr/bin/caddy
COPY auth-service/package*.json ./auth-service/
COPY ingestion-service/package*.json ./ingestion-service/
COPY analytics-service/package*.json ./analytics-service/
COPY report-service/package*.json ./report-service/
RUN npm ci --prefix auth-service && npm ci --prefix ingestion-service \
    && npm ci --prefix analytics-service && npm ci --prefix report-service \
    && npm cache clean --force

COPY auth-service ./auth-service
COPY ingestion-service ./ingestion-service
COPY analytics-service ./analytics-service
COPY report-service ./report-service
COPY deploy/render/Caddyfile /etc/caddy/Caddyfile
COPY deploy/render/start.sh /app/start.sh

USER node
CMD ["sh", "/app/start.sh"]
