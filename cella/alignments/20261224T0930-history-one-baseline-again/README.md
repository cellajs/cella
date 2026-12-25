---
breaking: false
clientCacheBump: false
---
<!-- review:unreviewed -->

# When an app can squash its migration history

Nothing to do: an app's `backend/drizzle` is its own. An app that still holds `_side_effects` folders can squash its history into one baseline, once every database of the app holds its newest folder.

## What & why

The template's history is one baseline. Release 0.56.0 squashed it before a release had deployed the newest folder, so production stopped at the migrate step. 0.56.1 deployed the folders, and the squash followed. `pnpm generate -- --squash` stops while the live release lacks the newest folder. After a squash, a database built from nothing has no trigger while a later folder runs, so a hand-written statement that identifies a side-effect trigger by name fails.

## Blast radius

No app has to follow. An app with `_side_effects` folders gets the same check on its own hand-written statements only after its own squash.

## Run

No script: manual.

## Manual steps

1. Squash only when every deployed database of the app ran the release that holds the newest folder of `backend/drizzle`. The squash checks production; check staging yourself. A database behind that folder stops at the migrate step.
2. `pnpm generate -- --squash`, then commit `backend/drizzle`. A database at the newest folder records the baseline and runs nothing.
3. A local database behind the newest folder migrates with the commit before the squash first, or starts afresh.

## Verify

```sh
ls backend/drizzle                                           # one baseline folder and side-effects.sql
pnpm generate && git status --porcelain -- backend/drizzle   # no line
pnpm test                                                    # the test setup migrates its databases
```
