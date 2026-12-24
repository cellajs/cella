---
breaking: false
clientCacheBump: false
---
<!-- review:unreviewed -->

# The template's migration history is one baseline again

Nothing to do: an app's `backend/drizzle` is its own. An app that still holds `_side_effects` folders can squash its history the same way, once every database of the app holds its newest folder.

## What & why

The template squashed its 33 migration folders into one baseline. The six `_side_effects` folders went with them: `side-effects.sql` replaced them on 2026-12-17. A database built from nothing now has no trigger while a later folder runs, so the template's own test run fails on a hand-written statement that identifies a trigger of the side effects by name.

## Blast radius

No app has to follow. An app with `_side_effects` folders gets the same check on its own hand-written statements only after its own squash.

## Run

No script: manual.

## Manual steps

1. Squash only when every deployed database of the app ran the release that holds the newest folder of `backend/drizzle`. A database behind that folder stops the migrate step with a message that identifies the folder.
2. `pnpm generate -- --squash`, then commit `backend/drizzle`. A database at the newest folder records the baseline and runs nothing.
3. A local database behind the newest folder migrates with the commit before the squash first, or starts afresh.

## Verify

```sh
ls backend/drizzle                                           # one baseline folder and side-effects.sql
pnpm generate && git status --porcelain -- backend/drizzle   # no line
pnpm test                                                    # the test setup migrates its databases
```
