---
breaking: true
clientCacheBump: false
caughtBy: nothing
grep: OTEL_TRACES_SAMPLER, cdc.activity.create, cdc.message.send, sync.activitybus.receive, user.count, organization.count, repeated, _trace
---
<!-- review:unreviewed -->

# Every span recorded, one flush span, no count gauges

The upgrade applies this alignment's rename table before it merges: `activeSpanIsSampled` is `activeSpanRecords`. Left to the app: a fixture of an `ActivityEvent` drops `trace: null`, a caller of CDC's `withSpan` passes span options, and a monitor that reads `user.count`, `organization.count`, `repeated` or one of three CDC span names follows.

## What & why

Every span is recorded: `OTEL_TRACES_SAMPLER` is not read. CDC opens one `cdc.flush` span with links to the writes it records. `cdc.activity.create`, `cdc.message.send`, `sync.activitybus.receive` and `_trace` on the CDC message are gone: a bulk change filled the span queue. A CDC hosted by the API reports under its own `service.name`. `createLog` writes every line, without `repeated`. The gauges `user.count` and `organization.count` are gone: `app.counts` holds the totals.

## Blast radius

An app with fixtures of activity events, its own CDC spans, or a monitor's queries. CDC and the API deploy together: the message between them changed. A monitor loses the two gauges and gets every repeated log line. No schema, API or cache change.

## Run

No script: the upgrade applies `renames.json` and commits the result on the upgrade branch with the trailer `Cella-Renames`. To apply the table outside an upgrade:

```sh
pnpm cella align rename 20261229T1135-every-span-recorded-and-one-flush-span           # report only
pnpm cella align rename 20261229T1135-every-span-recorded-and-one-flush-span --write   # apply to the tracked files
```

## Manual steps

1. A test fixture or code that builds an `ActivityEvent`: delete `trace`. `messageTraceSchema` and `TraceContext` are gone from `#/lib/activity-bus`.
2. A caller of `withSpan` from `cdc/src/lib/tracing`: pass `{ attributes, links }` as the second argument. `fn` receives no trace context, and `sendMessageToApi` and `sendProductMessagesToApi` take none.
3. A machine or `description.yml` that sets `OTEL_TRACES_SAMPLER` or `OTEL_TRACES_SAMPLER_ARG`: remove both.
4. A monitor's query on `cdc.activity.create`, `cdc.message.send` or `sync.activitybus.receive`: read `cdc.flush`, with `cdc.lsn`, `cdc.changes` and `cdc.acts`. Under `singleVM`, CDC's spans, pool metrics and named events carry `<slug>-cdc`, and the relay's pool `<slug>-yjs`.
5. A monitor that reads `user.count` or `organization.count`: read the `app.counts` record.
6. A monitor that reads `repeated` on a log line: count the lines.
7. A test that works around the 30-second window of `createLog` (a new facade per line, a distinct message per case): use one facade.

## Verify

```sh
pnpm check
pnpm vitest run shared/src/telemetry/tracing.test.ts cdc/src/tests/flush-buffer.test.ts
```

After a write, the monitor shows one `cdc.flush` span under `<slug>-cdc`, with a link to the trace of the request that wrote. A request sent with a `traceparent` that ends in `-00` shows its server span.
