---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: trackedEventTypes, lacks tracked tables, tracked tables without REPLICA IDENTITY FULL, does not track:
generate: true
---
<!-- review:reviewed by:flipvanhaaren (2026-12-16, 9093549c) -->

# A table CDC reads is a captured table, and a change's event a change event

`TrackedType`, `TrackedTable` and `TrackedModel` of `#/tables` are `CapturedType`, `CapturedTable` and `CapturedModel`. `TrackedEventType` and `trackedEventTypes` of `shared` are `ChangeEventType` and `changeEventTypes`. The type check names each app site: no codemod.

## What & why

"Tracked" named two things: a table CDC reads, and a product type whose seen marks count. CDC's tables are captured now, from change data capture, in names, comments, docs and log lines. The seen marks keep their word (`isSeenTracked`, `seenTrackedProductTypes`). An event of a row change is a change event.

## Blast radius

An app whose own code imports one of the five names, or matches CDC's setup problems by their text. An app that only has the template's copies is unaffected. No wire or schema change.

## Run

No script: manual.

## Manual steps

1. Import the new names where the type check fails, and in a `vi.mock('shared')` factory that returns `trackedEventTypes`.
2. Run `pnpm generate`. It writes a side-effects folder that differs from the last one in one SQL comment. No hand-written SQL.
3. A monitor that matches the `setupProblems` of CDC's health answer takes the new texts: `lacks captured tables`, `captured tables without REPLICA IDENTITY FULL` and `does not capture:`.

## Verify

```sh
pnpm generate   # a second run reports the migration unchanged
pnpm check
```
