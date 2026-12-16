---
breaking: true
clientCacheBump: false
caughtBy: nothing
grep: entity-sync-queries, mayCreateBundleIn
---
<!-- review:reviewed by:flipvanhaaren (2026-12-16, 4559a213) -->

# The background fill's lists move to background-fill.app.ts

`frontend/src/entity-sync-queries.app.ts` becomes `frontend/src/background-fill.app.ts`. The upgrade moves the app's
copy along. Where the old file is still there after it, the app moves it over the new one: until then the background
fill loads the template's lists. The fill itself now skips the lists of a product that is switched off, and the
bundle list leaves the fill.

## What & why

The file names the lists the background fill loads for offline use, members among them, and a member list is no synced
list: a signal refetches it. The file stays at the root of `frontend/src` and takes the name of its one
reader, `query/sync/background-fill.tsx`. The export `backgroundFillQueries` and its types keep their names.

The template's copy no longer asks `isSwitchOn`: `background-fill.tsx` leaves out each list whose query key names a
product in `switchedOffProductTypes`, an app's own products included. An app's checks still work and are redundant.

The bundle list is no longer filled. The exports card and the export dialog read it when they open, and the card shows
a spinner during its first read. `mayCreateBundleIn`, which only this file called, is deleted.

## Blast radius

Every app, as each fills this file. An app's own import of the old path or of `mayCreateBundleIn` fails the
typecheck, and its own docs and skills may name the old path. No database or cache change.

## Run

No script: manual.

## Manual steps

1. Not caught by the compiler. Where `frontend/src/entity-sync-queries.app.ts` still exists, run `git mv -f frontend/src/entity-sync-queries.app.ts frontend/src/background-fill.app.ts`: the app's lists replace the template's.
2. Replace the old path where the app's own docs, skills or comments name it.
3. Caught by the compiler. In the app's `background-fill.app.ts`, remove the import of `bundlesCanonicalOptions` and `mayCreateBundleIn` and the block that pushes the bundle list.
4. Optional: remove the `isSwitchOn({ product: … })` checks from the same file.

## Verify

```sh
test ! -e frontend/src/entity-sync-queries.app.ts
! git grep -n "entity-sync-queries" -- frontend/src
! git grep -n "mayCreateBundleIn" -- frontend/src
pnpm check
```

`background-fill.app.ts` holds a `case` for each channel type the app's old file had.
