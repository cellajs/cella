---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: otlp-endpoint, OTEL_EXPORTER_OTLP_ENDPOINT
---
<!-- review:reviewed by:flipvanhaaren (2026-12-16, ea9247b1) -->

# The monitoring config names the OTLP endpoint

`appConfig.monitoring` takes `otlpEndpoint` beside `dsn`: add `otlpEndpoint: ''` to `monitoring` in
`shared/config/config.default.ts`. A deployed mode that exports its telemetry names the monitor's OTLP endpoint there,
and the deploy description no longer carries the `otlp-endpoint` runtime secret.

## What & why

Every service exports its traces, metrics and logs to `monitoring.otlpEndpoint` when `OTEL_EXPORTER_OTLP_HEADERS`
holds the destination's key. The endpoint is the same on every machine of an environment and holds no secret, so it
lives in config beside the browser's DSN. `OTEL_EXPORTER_OTLP_ENDPOINT` still wins on a machine that sets it, such as a
developer's `.env` pointing at a local Collector. `resolveOtlpSink` takes the config's endpoint as its second argument.

## Blast radius

Every app, through the compiler: its `config.default.ts` lacks the field. A deployed app that set `otlp-endpoint`
stops exporting until its mode's config names the endpoint. A development `.env` keeps working. No database, cache or
lens change.

## Run

No script: manual.

## Manual steps

1. Caught by the compiler. `shared/config/config.default.ts`: `monitoring: { dsn: '', otlpEndpoint: '' }`.
2. Caught by the compiler. A direct call of `resolveOtlpSink(env)` passes the endpoint: `resolveOtlpSink(env, appConfig.monitoring.otlpEndpoint)`.
3. Not caught by the compiler. An app whose deploy set `otlp-endpoint` moves that value into the mode's config file as `monitoring.otlpEndpoint`, and keeps `otlp-headers` with `pnpm cella infra env`.
4. Not caught by the compiler. An app description that lists `OTEL_EXPORTER_OTLP_ENDPOINT` for a service of its own drops that entry.

## Verify

```sh
pnpm check
```

On a deployed machine, the service's boot log has no line saying `telemetry export is off`.
