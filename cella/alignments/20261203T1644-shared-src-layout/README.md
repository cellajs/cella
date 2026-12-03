---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: shared/blocknote, shared/health-app, shared/test-db, shared/stream-signal-types, shared/utils/event-loop-monitor, shared/utils/worker-lifecycle, shared/utils/monitoring-dsn, shared/utils/hash-source-id, shared/src/otel-log-transport, config-builder/frontend-csp, shared/src/utils/yjs-token
roots: backend, frontend, shared, cdc, yjs, sdk, cella
---

# `shared/src` is laid out by subject

An import of a moved `shared/src` file names its new path: `shared/utils/media-ref` is `shared/documents/media-ref`,
`shared/utils/worker-env` is `shared/service/worker-env`, `shared/pino` is `shared/telemetry/pino`, `shared/utils/hlc`
is `shared/sync/hlc`, `shared/utils/file-kind` is `shared/file-kind` and `shared/test-db` is `shared/testing/test-db`.
`safe-equal` and `bench-identity` are in `#/utils/`, `get-first-name` and `ws-url` in `~/utils/`,
`decline-hold` in `~/modules/user/` and `port-listeners` in `shared/scripts/`. `defaultCdcSlotName`,
`syncBulkMarkerPrefix`, `activityContextPrefix` and `securityEventPrefix` come from `shared/sync/replication`.
`shared/utils/hash-source-id`, `shared/cli-utils/display` and `shared/schema-evolution/config` are gone:
`formatHlc(millis, counter, sourceId)` of `shared/sync/hlc` builds an HLC timestamp. The codemod moves each file still
at its old path and re-points imports, `vi.mock` paths, quoted `.ts` paths and the `<path>#<export>` references of
`cella/infra/description.yml`.

## What & why

`shared/src` gives a subject its own folder: `documents/` (BlockNote, media references, Yjs), `service/` (what a Node
service boots with), `telemetry/` (OpenTelemetry, Pino, tracing) and `sync/` (clocks, stream frames, replication
names). `utils/` keeps helpers that name no app concept, and a file one package reads lives in that package. The export map has no `shared/blocknote`, `shared/health-app`, `./utils/*`,
`./cli-utils/*` or `./testing/*` entry: `./*` resolves every folder. Why: the root and `utils/` both held contracts two
packages read, with no rule for which.

## Blast radius

Every app that imports a moved file in its own code: an old specifier fails typecheck, and a stale `vi.mock` path, config
string or Markdown link fails nothing. An app whose own code names no moved file is unaffected.
No lens, database or `clientCacheVersion` change.

## Run

```sh
pnpm cella align run 20261203T1644-shared-src-layout                                                       # report only
pnpm cella align run 20261203T1644-shared-src-layout -- rewrite backend frontend shared cdc yjs sdk cella   # apply
```

## Manual steps

1. Where the upgrade left your copy of a moved file at its old path (pinned, ignored, or kept in a modify/delete conflict), `rewrite` moves it; where it reports `both exist`, merge the old copy into the new file and delete it.
2. Fix each `by hand` line of `shared/utils/hash-source-id`: a timestamp built with `hashSourceId(sourceId)` becomes `formatHlc(millis, counter, sourceId)` of `shared/sync/hlc`.
3. Fix each `by hand` line `<specifier> is now frontend/src/…` or `backend/src/…`: that file belongs to one other package, and the lines yours reads from it move into your own package.
4. Fix each `by hand` line of `shared/service/worker-env`: a `vi.mock` factory, an `export *`, a namespace or a dynamic import that names a replication constant takes it from `shared/sync/replication`.
5. Re-point an old path in text the codemod leaves alone: a comment, Markdown, an entry of `biome.jsonc` or `knip.jsonc`, a config string without `.ts`.

## Verify

```sh
pnpm cella align run 20261203T1644-shared-src-layout    # 0 files to move, 0 specifiers and paths to rewrite, 0 by hand
pnpm cella align show 20261203T1644-shared-src-layout   # grep: no app hits
pnpm check
```
