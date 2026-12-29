---
breaking: true
clientCacheBump: false
caughtBy: nothing
grep: traceRequests, otel-log-transport, pino-abstract-transport, toLogRecord, RESPONSE_ALREADY_SENT, getRequestListener
---
<!-- review:unreviewed -->

# One server span per request, and log lines exported in process

Delete `traceRequests` from the app's `services` entries and mount `instrumentRequest` first in a listener the app builds without `createBaseApp`. An app-owned bundle drops its `otel-log-transport` entry and the `pino-abstract-transport` dependency, and a caller of `toLogRecord` imports it from `shared/telemetry/log-record` and passes a line's fields alone.

## What & why

`instrumentRequest` opens every server span, and the HTTP instrumentation opens none: `tracedPorts` and `traceRequests` are gone. A crash on the OAuth listener was missing from its span. `backend/src/lib/tracing.ts` requires `pg` after it builds the instrumentations: a bundle loaded `pg` first and exported no query spans. A service's SDK exports its log lines in process: the worker transport `otel-log-transport` held up an exit for 10 seconds. The request line stays on the console.

## Blast radius

An app with its own backend service, listener, bundle entry or `toLogRecord` caller. A monitor shows one server span per request, the origin alone on an outbound request's span, no request log lines, and query spans from bundled services. No schema, API or cache change.

## Run

No script: manual.

## Manual steps

1. `shared/config`: delete `traceRequests` from each `services` entry. A service on `createBaseApp` is traced without it.
2. A listener the app builds without `createBaseApp` (its own `Hono` app passed to `serve` or `getRequestListener`): mount `instrumentRequest` from `#/middlewares/request-middlewares` first. Without it, its requests get no server span and no query spans. A health app stays without it.
3. A handler that writes to Node's response itself and returns `RESPONSE_ALREADY_SENT`: return a marker with the real status, as `withAmbientRequest` in `backend/src/modules/oauth-server/oauth-listener.ts` does.
4. An app-owned `rolldown.config.ts`: remove its `otel-log-transport` entry, and `pino-abstract-transport` from that package's dependencies.
5. An import from `shared/telemetry/otel-log-transport`: the file is `shared/telemetry/log-record`. `toLogRecord` takes the line's fields alone, with `level` as its label (`INFO`), and returns no time or trace. A caller that builds a record for a chosen moment sets `timestamp` and `context` itself.
6. An app service with its own logger: build its `createOtelSDK` with the `service.name` its `createLogger({ service })` has. With another name, its lines stay on the console.
7. A test that wraps a request in `suppressTracing` for `instrumentRequest` to lift, or that calls `instrumentations([...ports])`: send the request plain. `instrumentations` is private to `backend/src/lib/tracing.ts`.

## Verify

```sh
pnpm check
pnpm --filter backend --filter cdc --filter yjs-relay build
pnpm boot:check
```

`pnpm boot:check` prints `✓ api exports its query spans` and, with jobs enabled, `✓ jobs exports its query spans`. A request to each listener of the app shows one span of kind server in the monitor, with its status code and route, and a crash in its handler shows as an `exception` event on that span.
