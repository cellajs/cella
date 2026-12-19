<!-- review:unreviewed -->
# Observability

This page explains where the services send [OpenTelemetry](https://opentelemetry.io/docs/) traces, metrics and logs, how to instrument a service, and what the health endpoints answer.

### TL;DR

Every Node service shares one OpenTelemetry setup and sends traces, metrics and logs to any OTLP endpoint. The browser reports errors, sessions and page views to a DSN. One trace follows a request through the API, from the browser click where the app names a DSN. A second follows a database change from CDC into the API.

## Architecture

```
            shared/src/telemetry/otel.ts: one setup for every Node service
          ┌──────────────────────┼──────────────────────┐
          ▼                      ▼                      ▼
    backend image               cdc                    yjs
    HTTP + database spans,      a trace per change,    connection gauges
    sync and schema metrics     replication gauges
          │                      │                      │
          └──────────────────────┼──────────────────────┘
                                 ▼
               OTLP sink: any OTLP endpoint

    frontend: errors, sessions and page views to a DSN
          └── with a DSN, traceparent and session.id on API calls ──▶ backend
```

Every span, metric and log record says where it came from:

- **Service:** `{slug}-<name>`, such as `{slug}-api` or `{slug}-cdc`. A process of the backend image takes its `SERVICE` as the name.
- **Release:** `RELEASE_SHA`, or a checkout's commit. The browser build reports the same one.
- **Environment:** the mode it runs in.

Spans and metrics also carry `service.instance.id`, one id per process, which tells two machines of one service apart.

## Destination

A process exports when the mode's config names `monitoring.otlpEndpoint` and `OTEL_EXPORTER_OTLP_HEADERS` holds the destination's ingest key. Traces, metrics and logs go to this OTLP base URL, as JSON over HTTP, gzipped unless `OTEL_EXPORTER_OTLP_COMPRESSION` says otherwise. Without the endpoint or the ingest key, telemetry stays in the process. No service serves a Prometheus scrape target: `/public/metrics` holds only the public counts the website shows.

```ts
// shared/config/config.production.ts: the monitor's OTLP endpoint
monitoring: { otlpEndpoint: 'https://<monitor>/otlp' },
```

```sh
# .env: its key
OTEL_EXPORTER_OTLP_HEADERS=authorization=Bearer <key>
```

`OTEL_EXPORTER_OTLP_ENDPOINT` wins over the config, with or without headers. It points one machine at a local Collector, or any backend that takes OTLP over HTTP. The other standard `OTEL_*` variables apply too, such as an endpoint for traces alone or the trace sampler. Without `OTEL_TRACES_SAMPLER`, a service records every request it serves, also one whose caller flags its trace as not sampled; any other span keeps its remote sender's choice.

On a deployed machine, you set the headers as a runtime secret, and any other variable in the service's `env` in [description.yml](../infra/description.yml).

### Browser reports

The browser sends errors, one session per page load and a record per page view to a DSN, in the Sentry envelope protocol, through Sentry's browser SDK ([monitoring.ts](../../frontend/src/lib/monitoring.ts)). It has no OTLP export, and without a DSN it sends nothing.

You name the DSN per mode as `monitoring.dsn` in its config, and a deployed mode's CSP allows its origin. In development and tunnel the browser reports to it only with `VITE_MONITORING=true` in `frontend/.env`.

An error that reaches any React boundary counts as unhandled, and a failure the app caught and continued from as handled. A session names the signed-in user by id alone. No span, web vital, replay or cookie leaves the browser, and the privacy policy says so.

A page view is a log record sent each time the router resolves a new path. Its body and its `event.name` are `page.viewed`, and a monitor knows it by `event.name`: the body is free text. It names the route's pattern as `url.template` and the boundary of its layout as `page.boundary`, never the address. Every record carries the page load's `session.id`, and the user id when someone is signed in.

The first page view of a page load also names the referring site's host as `page.referrer_host`, and the link's `utm.source`, `utm.medium` and `utm.campaign`, when each is a plain name: an address or free text stays in the browser.

A session's duration is the time its page was visible. Each time the page hides, the session's update carries the visible seconds so far.

## App counts

A monitor asks for the app's counts with a `POST` to `/public/metrics:send-counts` of the API, an empty JSON object as its body. The ask needs no key: the counts go only where the app's telemetry goes. The API answers before it counts:

- 202: the count runs.
- 429: this process counted less than 10 minutes ago, and `Retry-After` says when to ask again.
- 409 `telemetry_export_off`: no OTLP endpoint is set, so the counts have nowhere to go.

The counts leave as one log record, alone in its export. Its event name is `app.counts` and its severity INFO. Its body is a string of JSON text. The resource's `deployment.environment.name` names the environment, as on every record.

The count reads the channel counters CDC keeps, which never count a draft. Only tenants of a counted kind count: a demo's or a test's organization never leaves the app. No field names a person.

The text is one JSON object in columns:

- `userCount` and `organizationCount`: the totals of the public counts
- `roles`: the organization's roles, in declared order
- `types`: the types below the organization: the first product type, the channel types, the other product types
- `memberCounts` and `entityCounts`: the totals over all organizations, in the order of `roles` and `types`
- `organizations`: at most 6,000, those with the most members, sorted by id

Each organization is an array of its id, its name, its members by role and its rows by type, in the same orders. A count is a whole number, zeros included. Each id, role and type appears once, and an unchanged count gives the same text.

```json
{
  "userCount": 2140, "organizationCount": 37,
  "roles": ["admin", "member"], "types": ["attachment", "page"],
  "memberCounts": [41, 2310], "entityCounts": [5120, 880],
  "organizations": [["<id>", "Acme", [3, 40], [410, 72]]]
}
```

The text keeps a budget. Escaped as a JSON string, it stays under 3 MiB, and under 900 KiB gzipped. Over budget, names are cut to 64 characters first. Then the smallest organizations, by members plus rows, leave the list until the text fits. The totals still count them.

## Add a service

Give a new service the parts below. CDC is the reference:

- [pino.ts](../../cdc/src/lib/pino.ts) names the service and its destination once, and ships logs there.
- [tracing.ts](../../cdc/src/lib/tracing.ts) starts the shared setup under that name.
- [main.ts](../../cdc/src/main.ts) runs the service in a process of its own: telemetry first, then a graceful shutdown that flushes it when the process is told to stop.
- A service that serves HTTP mounts the shared health app ([health-app.ts](../../shared/src/service/health-app.ts)).
- A service that runs as a `SERVICE` of the backend image starts the backend's SDK from [tracing.ts](../../backend/src/lib/tracing.ts) and imports it on its entry's first line, as a bare import. A `pg` loaded before it makes no query span.
- A service built on `createBaseApp` declares `traceRequests` in its `services` entry of the config. [tracing.ts](../../backend/src/lib/tracing.ts) then lists its port, and each request makes one server span, the tracing middleware's. Any other listener keeps the HTTP instrumentation's span. CDC and Yjs in their own processes run no HTTP instrumentation: their requests make no span.

### Metrics

Use observable gauges for runtime state, and counters or histograms for request-scoped measurements. A gauge callback that reads elsewhere, such as the database, must fit its read in `otel.callbackTimeoutMs`. Name a metric without its unit and pass the unit as `unit`, such as `process.memory.usage` with `unit: 'By'`.

A service started on its own reports its runtime, its process and its database pool once a minute. `OTEL_METRIC_EXPORT_INTERVAL` sets another interval in milliseconds. Pass a service's main pool to `createOtelSDK` as `pool`.

## Add tracing

### Manual spans

Use `@opentelemetry/api` directly in any service with OTel started. CDC's `withSpan()` runs a function in a span.

### Span names and attributes

Three rules keep names alike across services:

- A span name is a constant in [span-names.ts](../../shared/src/telemetry/tracing/span-names.ts), under its service prefix such as `cdc.*`, never an inline string.
- When a group of spans shares attributes, add an attribute builder to the shared tracing module.
- Attribute keys are dotted lower snake case, such as `activity.subject_id`.

## What is emitted

| Family | Emitted by | What it shows |
| --- | --- | --- |
| HTTP server, outbound fetch, Postgres query | Backend | Every request except an untraced one and the favicon as one server span, and every query that runs inside a span such as a request's, by the OTel conventions: a request's method, route, path and query, status and the caller's user agent, and a query's text without its values |
| `db.transaction` span | Backend | Each transaction that runs inside a span such as a request's, with its statements as query spans beside it. Its wait for a connection, its opening and its COMMIT or ROLLBACK are timed as attributes of this span and make no span of their own |
| `db.tenant_wait` span | Backend | The wait of such a transaction while its tenant holds as many of the pool's connections as one tenant may, until one of that tenant's transactions ends or the connect deadline refuses it |
| `request.route`, `request.method` | Backend | On each query and `db.transaction` span: the route and method of the request it runs in, as that request's span names them. A request dispatched inside another names the outer one. A job, the OAuth service and work that outlives its request name neither |
| `job <name>` span | Jobs service | Each run of a cron job and each batch of a queue handler as a root span, with its queries and log lines inside. A failed one records its exception and ends with status ERROR |
| `nodejs.eventloop.*`, `v8js.*`, `process.*` | Every service | Event loop delay and use, heap and garbage collection, resident memory against its limit, CPU, uptime |
| `db.client.connection.*` | Every service | Its main pool's connections in use and idle, its maximum, requests waiting |
| `postgresql.*` | Jobs service | Sessions against the server's limit, lock waits, the WAL its replication slots hold, and more |
| `user.count`, `organization.count` | Jobs service | The app's accounts with a proven address and its organizations, test tenants left out, counted every 15 minutes |
| `sync.*` | Backend | A change arriving from CDC and its fan-out to streams |
| `cdc.*` | CDC | Each WAL message and recorded activity, replication status, the socket to the API |
| `yjs.*` | Yjs | Open connections, documents and clients |

A log record carries the trace and span it was written in. Four rules map a log line onto it:

- The line's fields become the record's attributes, its ids under the names in the table below.
- A logged error also becomes `exception.type`, `exception.message` and `exception.stacktrace`.
- The request line's body is its method, route, status and duration, never the path. The path and query, without secrets, are an attribute beside the user id.
- Any other line written in a request names its request id and the ids its guards have set: the user, the sign-in session, the organization, and the tenant with its kind. A line outside a request, such as a job's, names none.

Code writes a line's ids in camelCase, and the console and stdout keep them so. The record names the tenant, the organization and the user as spans do, and the request as `request.id`. A monitor joins a record to its spans by them:

| On the line | In the record |
| --- | --- |
| `tenantId`, `tenantKind` | `tenant.id`, `tenant.kind` |
| `organizationId` | `organization.id` |
| `userId` | `user.id` |
| `requestId` | `request.id` |
| `sessionId` | none: `session.id` names the page load |

A line that holds a dotted name itself, such as `user.id`, keeps it, and its camelCase twin is left out.

## Redaction

Redaction keeps tokens out of telemetry. They travel in request URLs, such as magic-link paths and OAuth callbacks. One function, `redactUrl` in [redact-url.ts](../../shared/src/telemetry/redact-url.ts), removes them from spans, logs and the browser's reports alike. The span processor in [redacting-span-processor.ts](../../shared/src/telemetry/tracing/redacting-span-processor.ts) runs before every exporter and also drops the caller's IP address.

When you add a token route, add its template to `secretPathTemplates` in redact-url.ts, and a new token query key to `sensitiveQueryKeys`.

## Trace correlation

An edit leaves two traces on its way from one browser tab to another, and its activity joins them:

- **Request:** the request's server span starts it. Where the app names a DSN, the browser sends `traceparent` on API calls and the server span continues that trace.
- **Change:** CDC starts one per change and sends its context as `_trace` with the message. The backend's `sync.activitybus.receive` span continues it. The change's activity keeps the trace id of the request that wrote it.

A stream frame carries no trace context: what another browser tab does with the change is in neither trace.

A request span records the page's session as `session.id`, from the request's `baggage`, and who acted and where, as the guards resolve them:

- `user.id`, and `proof.type`: `session`, `api_key` or `access_token`
- `proof.presented` on a request no proof verified: the kind of proof it carried, by the same names
- `request.known_browser` on a request no proof verified: `true` when its browser holds the signed device cookie of an earlier sign-in
- `request.background`: `true` on a read the browser made on its own, such as the background fill of another organization
- `tenant.id`, `tenant.kind`
- `organization.id`, `organization.name`, `organization.timezone`
- `user_agent.original`, and the client hints `http.request.header.sec-ch-ua`, `-mobile` and `-platform`

A request in an organization also records the days it counts on. `usage.day` is its calendar day in the organization's zone, or in UTC without one. When a user acts by a session or an access token, `usage.previous_day` is the user's active day before it in the organization, and `usage.previous_project_day` the one in any organization.

Any other request records its day alone and keeps none: one without a user's session or access token, an API key's among them, one answered 400 or above, a background read, and one in a tenant whose kind `appConfig.tenantKinds` does not count. A monitor counts no request answered 400 or above as usage, and no user for a background read.

A loaded page names its organization with each request, or says it shows none. A read for any other organization is a background read. A request sent while a page loads names nothing, so the page's own reads count.

Each day before is a date, or `none` for a user with no active day before. The app records each one it knows. A day's first request in an organization, and any request while its stamp runs or after it failed, records neither. A stored day after the request's leaves out that day before alone, as around midnight or across time zones. A user just active in an organization ahead in time then has no `usage.previous_project_day` in one behind, and keeps `usage.previous_day`.

To know the days before, the app keeps each user's last two active days per organization and overall.

It records an exception only for an answer of 500 or above. A service reads a caller's `baggage` and passes none on.

## Health endpoints

Every HTTP service answers `GET /health` with a shallow 204 for the agent behind the load balancer's check and for liveness probes. `?depth=full` returns the service's components, each a status and a reason, and nothing more: anyone may read it. A count or a measurement is a metric, and the text of a failure is in the service's log.

| Service | Components |
| --- | --- |
| Backend | The API, the database and each enabled service (CDC, Yjs, MCP, OAuth, jobs) |
| CDC | Its own grade, which its health report carries to the API |
| Yjs | The relay and its log listener |
| MCP | The API and the database |
| OAuth | The database and the signing key |
| Jobs service | The API, the database and the jobs |

The full answer is a JSON body of the app's own, not the `application/health+json` format of the health-check draft. A component is `healthy`, `degraded` or `unhealthy`. Degraded is slow, not down: it warns and passes a deploy. Unhealthy needs a person and fails a deploy's smoke step.
