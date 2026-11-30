---
breaking: false
clientCacheBump: false
grep: appRetentionSteps, apply_retention
generate: true
---

# The app's retention steps have a file of their own

An app that edited `backend/scripts/migrations/10-retention.migration.ts` to run SQL before the sweeps moves those
statements into `appRetentionSteps` in `backend/src/db/app-retention-steps.ts`, reverts the migration producer, and pins
the new file.

## What & why

`apply_retention()` runs every statement of `appRetentionSteps` first, before a partition drops, a tombstone goes or a
row is swept: work in the database that must read rows before they age out, such as a roll-up of daily counts. A step
runs in the nightly job's call and in the call each migration makes. One that fails ends the call. The template ships
the list empty, and the procedure's text is then unchanged.

## Blast radius

Not breaking: a new file, empty in the template, and an app that never edited the producer gets the same procedure.
No lens or `clientCacheVersion` change. An app that moves its steps regenerates its side-effect migration.

## Run

No script: manual.

## Manual steps

1. Move each statement the app added to `apply_retention()` into `appRetentionSteps`, one string per statement, without its semicolon.
2. Revert `backend/scripts/migrations/10-retention.migration.ts` to the template's text.
3. Add `backend/src/db/app-retention-steps.ts` to `pinned` in `cella/cella.config.ts`.
4. Run `pnpm generate` and read the side-effect migration's diff: only the comments around the steps inside the procedure should move.

## Verify

```sh
pnpm generate
pnpm check
```
