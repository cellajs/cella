---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: setupProblems, processingLatency
---
<!-- review:unreviewed -->

# A health component is a status and a reason

Every service's `/health?depth=full` answers `{ status, uptime, version, components }`, and each component is `{ status, reason? }`. `createHealthApp` takes `components` in place of `full`. An app's `health.app.ts` drops `checkedVia`, `latencyMs`, `ageMs` and `details`, and a monitor that read CDC's or the Yjs relay's full answer reads their components.

## What & why

The API cut its answer to status and reason, while the frontend checked it against the full component schema: every check failed and the Info panel read "Status unavailable". `HealthComponent` in `shared/health-status` is now the one shape every service answers and every reader checks. `gradeApi`, `gradeProbe`, `rollupStatus`, `CdcSocketSnapshot` and `cdcSocket.getSnapshot()` are gone; `cdcSocket.isConnected()` replaces the snapshot.

## Blast radius

An app whose `health.app.ts` returns components, or that mounts `createHealthApp` for a service of its own. A monitor that reads CDC's `replication`, `setupProblems`, `failure` or `metrics`, or the relay's `listener`. No database change and no `clientCacheVersion` bump.

## Run

No script: manual.

## Manual steps

1. `backend/src/lib/health.app.ts`: each component keeps `status` and `reason`; send a measurement it carried in `details` as a metric.
2. A service of the app's own: `createHealthApp({ version, components })`, where `components` returns its components by name.
3. A monitor of CDC's `setupProblems` or `failure` reads CDC's log, and a monitor of the relay's listener reads `components.listener`.

## Verify

```sh
pnpm check
```
