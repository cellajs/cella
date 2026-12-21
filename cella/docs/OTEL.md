<!-- review:unreviewed -->
# Observability

This page explains how services export [OpenTelemetry](https://opentelemetry.io/docs/) traces, metrics, and logs, how to instrument a new service, and how health checks work.

### TL;DR

Every Node service shares one OpenTelemetry setup (`shared/src/telemetry/otel.ts`) exporting traces, metrics, and logs to any OTLP endpoint. The browser reports errors, sessions, and page views separately to a Sentry DSN. One trace follows an HTTP request (from the browser when a DSN is configured); a second follows each database change from CDC back into the API.

## Architecture

```text
            shared/src/telemetry/otel.ts (shared Node setup)
          ┌──────────────────────┼──────────────────────┐
          ▼                      ▼                      ▼
    backend image               cdc                    yjs
    HTTP + DB spans,            per-change traces,     connection gauges
    sync & schema metrics       replication gauges
          │                      │                      │
          └──────────────────────┼──────────────────────┘
                                 ▼
                       OTLP sink (HTTP/JSON)

    frontend: errors, sessions, and page views → Sentry DSN
          └── with DSN: traceparent + session.id on API calls ──▶ backend
```

Every signal identifies its origin with `service.name` (`{slug}-<name>`, using `SERVICE` for backend-image processes), release (`RELEASE_SHA` or commit SHA, shared with the browser), environment (mode), and `service.instance.id` (per process on spans and metrics).

## Destination

Services export gzipped OTLP JSON over HTTP when the mode sets `monitoring.otlpEndpoint` and `OTEL_EXPORTER_OTLP_HEADERS` holds the ingest key (override compression via `OTEL_EXPORTER_OTLP_COMPRESSION`). Without both, telemetry stays local. No service exposes a Prometheus scrape endpoint (`/public/metrics` serves public website counts only).

```ts
// shared/config/config.production.ts
monitoring: { otlpEndpoint: 'https://<monitor>/otlp' },
```

```sh
# .env (or runtime secret in production)
OTEL_EXPORTER_OTLP_HEADERS=authorization=Bearer <key>
```

`OTEL_EXPORTER_OTLP_ENDPOINT` overrides config with or without headers (useful for a local Collector). Standard `OTEL_*` variables apply; without `OTEL_TRACES_SAMPLER`, services sample every served request even if a caller marked its trace unsampled. Set headers as a runtime secret and other `OTEL_*` overrides under `env` in [description.yml](../infra/description.yml).

### Browser reports

The browser uses Sentry's SDK ([monitoring.ts](../../frontend/src/lib/monitoring.ts)) to send handled/unhandled errors, visible session duration, and route-template page views (`page.viewed`) to `monitoring.dsn` (allowed in CSP; requires `VITE_MONITORING=true` in dev and tunnel). It never exports OTLP, and **never** sends spans, web vitals, replays, cookies, full URLs, or free-text referrers/UTMs.

## App counts

Monitors can trigger an on-demand count export with `POST /public/metrics:send-counts` (empty JSON body, no auth required; returns `202`, `429` during its 10-minute cooldown, or `409 telemetry_export_off`). The API asynchronously exports non-PII totals and per-organization role/entity counts from CDC's channel counters as a single `app.counts` OTLP log record, excluding drafts and demo/test tenants.

## Instrumenting a service

- **Standalone process** (use CDC as reference): configure [pino.ts](../../cdc/src/lib/pino.ts) and [tracing.ts](../../cdc/src/lib/tracing.ts), start telemetry first in [main.ts](../../cdc/src/main.ts) with graceful shutdown flush, and mount [health-app.ts](../../shared/src/service/health-app.ts) if serving HTTP.
- **Backend-image `SERVICE`:** Bare-import [backend/src/lib/tracing.ts](../../backend/src/lib/tracing.ts) on the entry file's first line before `pg` loads (otherwise DB queries produce no spans). Services on `createBaseApp` declare `traceRequests` in config; standalone CDC and Yjs run without HTTP instrumentation.
- **Metrics:** Use observable gauges for runtime state (callbacks must finish within `otel.callbackTimeoutMs`) and counters/histograms for request work. Pass units separately via `unit` (e.g. `process.memory.usage` with `unit: 'By'`). Pass the main DB pool as `pool` to `createOtelSDK` (exports every minute, override via `OTEL_METRIC_EXPORT_INTERVAL`).
- **Manual spans:** Use `@opentelemetry/api` directly (or CDC's `withSpan()`). Define span names as prefixed constants in [span-names.ts](../../shared/src/telemetry/tracing/span-names.ts), share attribute builders where reused, and use dotted `lower_snake_case` attribute keys.

## What is emitted

| Family | Emitted by | What it shows |
| --- | --- | --- |
| HTTP, outbound fetch, Postgres query | Backend | Server spans (excluding untraced routes and favicon) and child SQL spans (parameterized text only) |
| `db.transaction` | Backend | Transaction spans with connection wait, open, and commit/rollback timings as attributes |
| `db.tenant_wait` | Backend | Wait time when a tenant hits its per-tenant DB pool cap |
| `request.route`, `request.method` | Backend | Propagated onto child query/transaction spans (outer route for internal dispatches; omitted on jobs/OAuth/async work) |
| `job <name>` | Jobs service | Root span per cron run or queue batch, recording exceptions with `ERROR` status on failure |
| `nodejs.eventloop.*`, `v8js.*`, `process.*` | Every service | Event loop lag/utilization, heap/GC, RSS memory vs limit, CPU, uptime |
| `db.client.connection.*` | Every service | Main pool active/idle connections, max size, waiting requests |
| `postgresql.*` | Jobs service | Server session counts vs limit, lock waits, replication slot WAL lag |
| `user.count`, `organization.count` | Jobs service | Verified accounts and organizations (excluding test tenants), counted every 15 minutes |
| `sync.*` | Backend | CDC change ingestion and SSE fan-out |
| `cdc.*` | CDC | WAL messages, recorded activities, replication status, API socket health |
| `yjs.*` | Yjs | Open connections, documents, and active clients |

**Logs:** Log records attach their active trace/span IDs, map logged errors to `exception.*`, and keep request log bodies free of raw paths (path/query go into redacted attributes). CamelCase IDs (`tenantId`, `tenantKind`, `organizationId`, `userId`, `requestId`) map automatically to dotted OTel keys (`tenant.id`, `organization.id`, `user.id`, `request.id`), **except `sessionId`**, which is never mapped to `session.id` because `session.id` identifies the browser page load.

## Redaction

`redactUrl` ([redact-url.ts](../../shared/src/telemetry/redact-url.ts)) strips secrets from URLs (magic links, OAuth callbacks) across spans, logs, and browser reports. [redacting-span-processor.ts](../../shared/src/telemetry/tracing/redacting-span-processor.ts) runs before export and also drops caller IP addresses. When adding a token route or query parameter, register it in `secretPathTemplates` or `sensitiveQueryKeys`.

## Trace correlation

An edit produces two traces joined by its activity row:

- **Request trace:** Started by the API server span (or continued from the browser's `traceparent` when a DSN is configured).
- **Change trace:** Started by CDC per change and continued via `_trace` in `sync.activitybus.receive`; the activity row records the originating request's trace ID. SSE frames carry no trace context.

Request spans record `session.id` (from incoming `baggage`, which services read without forwarding), `user.id`, `proof.type` (`session`, `api_key`, `access_token`) or `proof.presented` on unauthenticated calls, `tenant.id`/`kind`, `organization.id`/`name`/`timezone`, `request.background`, and organization usage days (`usage.day`, `usage.previous_day`, `usage.previous_project_day`; omitted for 4xx+ responses, API keys, background reads, and uncounted tenant kinds). Only 5xx responses record span exceptions.

## Health endpoints

Every HTTP service returns a shallow `204` on `GET /health` for load balancer and liveness checks. `GET /health?depth=full` is public and returns custom JSON (not `application/health+json`) listing each component's status (`healthy`, `degraded`, or `unhealthy`) and reason. Counts belong in metrics and failure details in logs. `degraded` warns and passes deploys; `unhealthy` fails deploy smoke checks.

| Service | Components |
| --- | --- |
| Backend | API, database, and enabled services (CDC, Yjs, MCP, OAuth, jobs) |
| CDC | Replication health grade (reported to API) |
| Yjs | Relay and Postgres `LISTEN` listener |
| MCP | API and database |
| OAuth | Database and signing key |
| Jobs service | API, database, and jobs |
