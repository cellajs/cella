<!-- review:reviewed -->
# Observability

This page explains how services export [OpenTelemetry](https://opentelemetry.io/docs/) traces, metrics and logs.

### TL;DR

Every Node service shares one OpenTelemetry setup (`shared/src/telemetry/otel.ts`) exporting traces, metrics, and logs to any OTLP endpoint. The browser reports errors, sessions, and page views separately to a Sentry DSN. One trace follows an HTTP request (from the browser when a DSN is configured); a second follows each CDC flush, linked to the requests that wrote its changes.

## Architecture

```text
            shared/src/telemetry/otel.ts (shared Node setup)
          ┌──────────────────────┼──────────────────────┐
          ▼                      ▼                      ▼
    backend image               cdc                    yjs
    HTTP + DB spans,            per-flush traces,      connection gauges
    sync & schema metrics       replication gauges
          │                      │                      │
          └──────────────────────┼──────────────────────┘
                                 ▼
                       OTLP sink (HTTP/JSON)

    frontend: errors, sessions, and page views → Sentry DSN
          └── with DSN: traceparent + session.id on API calls ──▶ backend
```

Every signal identifies its origin with `service.name` (`{slug}-<name>`, using `SERVICE` for backend-image processes), release (`RELEASE_SHA` or commit SHA, shared with the browser), environment (mode), and `service.instance.id` (per process on spans, metrics and log records). Under `singleVM`, a CDC or Yjs relay inside the API process keeps its own `service.name`.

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

`OTEL_EXPORTER_OTLP_ENDPOINT` overrides config with or without headers (useful for a local Collector). Services record every span, whatever a caller's `traceparent` flag says: no sampler variable is read. Set headers as a runtime secret and other `OTEL_*` overrides under `env` in [description.yml](../infra/description.yml).

### Browser reports

The browser uses Sentry's SDK ([monitoring.ts](../../frontend/src/lib/monitoring.ts)) to send handled/unhandled errors, visible session duration, and route-template page views (`page.viewed`) to `monitoring.dsn` (allowed in CSP; requires `VITE_MONITORING=true` in dev and tunnel). It never exports OTLP, and **never** sends spans, web vitals, replays, cookies, page addresses (a report carries the route pattern), or free-text referrers/UTMs.

## App counts

Monitors can trigger an on-demand count export with `POST /public/metrics:send-counts` (empty JSON body, no auth required; returns `202`, `429` during its 10-minute cooldown, or `409 telemetry_export_off`). The API asynchronously exports non-PII totals and per-organization role/entity counts from CDC's channel counters as a single `app.counts` OTLP log record, excluding drafts and demo/test tenants.

## Named events

A named event is an act a monitor counts, such as `membership.created` or `auth.sign_in`. Its type is an object and a verb in the past tense, lowercase with a dot between.

Most named events come from CDC. Once a flush commits, CDC sends one record for each activity on its export list. An activity delivered again sends nothing. The list is in [export-changes.ts](../../cdc/src/pipeline/export-changes.ts). CDC also sends `sync.rebuilt` after a rebuild of sync counters, split by reason: one per rebuilt organization, or one without an organization when all were rebuilt.

The list counts:

- a sign-up, and a seat in an organization given or ended, by the operation or job that wrote
- a role moved, by the new role
- an invitation made or declined, and a tenant's status moved, by the status
- a sign-in, a sign-out and a step-up, by outcome
- sessions ended, by reason, and MFA or a factor turned on or off, by factor

A rejected request sends nothing: a monitor counts rejections from request spans. A bundle's request and download stay in the app.

The backend sends the few named events no captured table holds, through [send-named-event.ts](../../backend/src/lib/send-named-event.ts): a mail by its template, a cron job's outcome by its name, and a sign-up link mailed to an address without an account.

The record leaves through the OpenTelemetry Logs API to the same destination as the log lines. Its event name and its body are the type. Its attributes are:

- the detail a count splits by, under its own key, and `event.split_by`, which holds its key
- the place's ids, under the names a log record gives them: `tenant.kind`, `organization.id`, `user.id` and `request.id`

A record holds no email address, name, IP address or sign-in session. Its `user.id` is a user, never a service account. The record of an auth activity, such as a sign-in, holds neither its subject nor its other details: the activity keeps them. The record of an activity carries the moment of its change and links to the span its write ran in.

A record can be lost, and nothing sends it again. The stored activities keep the facts and `app.counts` corrects the totals. A day's count of an act, such as sign-ups, stays short. A record is lost when:

- the process stops right after the commit
- a burst holds more records than the log queue takes
- the destination stays away longer than an export waits, about 10 seconds
- the read of the tenants' kinds fails after the commit
- the commit succeeds and its confirmation is lost: the replay finds the activities recorded and sends nothing

## Instrumenting a service

- **Standalone process** (use CDC as reference): configure [pino.ts](../../cdc/src/lib/pino.ts) and [tracing.ts](../../cdc/src/lib/tracing.ts), start telemetry first in [main.ts](../../cdc/src/main.ts) with graceful shutdown flush, and mount [health-endpoint.ts](../../shared/src/service/health-endpoint.ts) if serving HTTP.
- **Backend-image `SERVICE`:** Import [backend/src/lib/tracing.ts](../../backend/src/lib/tracing.ts) in the entry file: it patches `pg` and `http` whatever loaded them first. `instrumentRequest` opens every server span. `createBaseApp` mounts it, and a listener built without `createBaseApp` mounts it first. Standalone CDC and Yjs run without HTTP instrumentation.
- **Metrics:** Use observable gauges for runtime state (callbacks must finish within `otel.callbackTimeoutMs`) and counters/histograms for request work. Pass units separately via `unit` (e.g. `process.memory.usage` with `unit: 'By'`). Pass the main DB pool as `pool` to `createOtelSDK` (exports every minute, override via `OTEL_METRIC_EXPORT_INTERVAL`).
- **Manual spans:** Use `@opentelemetry/api` directly (or CDC's `withSpan()`). Write the span name as a prefixed literal where the span starts and add its row to [What is emitted](#what-is-emitted), share attribute builders where reused, and use dotted `lower_snake_case` attribute keys.

## What is emitted

| Family | Emitted by | What it shows |
| --- | --- | --- |
| HTTP, outbound fetch, Postgres query | Backend | Server spans (excluding untraced routes and favicon), client spans with the origin of the address alone, and child SQL spans (parameterized text only) |
| `db.transaction` | Backend | Transaction spans with connection wait, open, and commit/rollback timings as attributes |
| `db.tenant_wait` | Backend | Wait time when a tenant hits its per-tenant DB pool cap |
| `request.route`, `request.method` | Backend | Propagated onto child query/transaction spans (outer route for internal dispatches; omitted on jobs/OAuth/async work) |
| `job <name>` | Jobs service | Root span per cron run or queue batch, recording exceptions with `ERROR` status on failure |
| `cdc.flush` | CDC | One span per flush that records its activities and hands them to the API, with `cdc.lsn`, `cdc.changes`, `cdc.acts` and a link to each request trace that wrote |
| `nodejs.eventloop.*`, `v8js.*`, `process.*` | Every service | Event loop lag/utilization, heap/GC, RSS memory vs limit, CPU, uptime |
| `db.client.connection.*` | Every service | Main pool active/idle connections, max size, waiting requests |
| `postgresql.*` | Jobs service | Server session counts vs limit, lock waits, replication slot WAL lag |
| `sync.*` | Backend | CDC change ingestion and SSE fan-out |
| `cdc.*` | CDC | WAL messages, recorded activities, replication status, API socket health |
| `yjs.*` | Yjs | Open connections, documents, and active clients |

**Logs:** A service's SDK exports its log lines in process. A record takes the trace and span of the moment it is logged, and maps a logged error to `exception.*`. The request line stays on the console: a monitor reads a request from its server span. CamelCase IDs (`tenantKind`, `organizationId`, `userId`, `requestId`) map automatically to dotted OTel keys (`tenant.kind`, `organization.id`, `user.id`, `request.id`), **except `sessionId`**, which is never mapped to `session.id` because `session.id` identifies the browser page load.

A log line whose span records its exception carries `spanHoldsException`: a monitor counts that exception from the span alone.

## Redaction

`redactText` ([redact.ts](../../shared/src/telemetry/redact.ts)) strips secrets from URLs (magic links, OAuth callbacks) in any text, and `redactValues` applies it to every string of a span, a log line, a log record, and a browser report. [redacting-processors.ts](../../shared/src/telemetry/redacting-processors.ts) runs before export and also drops caller IP addresses. A client span keeps only the origin of `url.full`. A test fails on a route parameter whose name ends like a secret until `secretPathTemplates` or `sensitiveQueryKeys` covers it.

## Trace correlation

An edit produces two traces joined by its activity row and a span link:

- **Request trace:** Started by the API server span (or continued from the browser's `traceparent` when a DSN is configured).
- **Change trace:** Started by CDC per flush. Its `cdc.flush` span links to the request traces that wrote, and the activity row records the originating request's trace ID. SSE frames carry no trace context.

Request spans record `session.id` (from incoming `baggage`, which services read without forwarding), `user.id`, `proof.type` (`session`, `api_key`, `access_token`) or `proof.presented` on unauthenticated calls, `tenant.kind`, `organization.id`/`name`/`timezone`, and `request.background`.

A request span also records three facts about who asked:

- `user.roles`: a list with the user's role in the request's organization. Only a membership of the organization itself adds one. An API key, and a person who belongs to a channel alone, get none
- `user.system_admin`: `true` on a session's request of a system admin. In an organization they act as its member, and this mark alone tells their request from another member's
- `request.id`: the id in its response's `X-Request-Id` header and its log lines

When a user acts by a session or an access token, a request in an organization also records the user's active days before it: `usage.previous_day` in the organization and `usage.previous_project_day` in any organization. The attributes are omitted for 4xx+ responses, rejections behind a redirect, API keys, background reads and uncounted tenant kinds.

A request the error handler responds to with an error below 500 is a rejection, and so is one of 500 or above with a type the code chose, such as `service_unavailable`. An error no code typed is a crash: its type is `server_error`. A rejection's span records three attributes:

- `rejection.type`: the error's type, as the client reads it
- `rejection.status`: the error's own status, also when the response to a rejected navigation is a redirect
- `rejection.reason`: why, where one type has several causes, as a lower snake case word such as `csrf` or a limiter's key

A rejected MCP tool call records them on the internal span of the route it runs, which shares the outer request's id. A monitor counts a rejection by its `rejection.type`, whatever the span's status. A reason can be finer than the response: the span tells a revoked API key from an expired one, and the client reads `invalid_api_key` for both, as for an unknown key.

A request span records an exception only for a crash.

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
