---
breaking: true
clientCacheBump: true
caughtBy: compiler
grep: wrong_books, remove_due_tenant, mintedAt, removeUserFactor, removeMyIdentity, removeMyEmail, removeUserIdentities, counted signal
generate: true
---
<!-- review:unreviewed -->

# Stored rows are deleted, tokens are issued, and the sync engine keeps sync counters

The upgrade applies this alignment's rename table to the app's files and to its last upgrade point before it merges: 83 names take the verb for what they do. A DELETE operation and a function that deletes stored rows is `delete`, a `mint` is `issue`, `generate` or `create`, `books` are `sync counters` and a `counted signal` is a `durable signal`. Left to the app: one migration, its stored LTI connection keys, and its own prose.

## What & why

Several verbs each said the same thing. `remove`, `drop` and `clear` stay for memory and caches; a stored row, an object or a DELETE operation is `delete`. `mint` is gone: a token, session, link or signing key is issued, an id or API key generated, a row created. The sync engine's `books` are `sync counters`. `names` as a verb became `identifies`, `holds`, `lists`, `specifies`, `states` or `matches`. `cella/AGENTS.md` lists the verbs.

## Blast radius

Every app. Four operation ids change (`deleteMyEmail`, `deleteMyIdentity`, `deleteUserFactor`, `deleteUserIdentities`) with their SDK names, and `deleteUserFactor` returns `deleted`: `clientCacheVersion` rises. One stored value, one SQL function and a key inside encrypted LTI connection keys change name.

## Run

No script: the upgrade applies `renames.json` and commits the result on the upgrade branch with the trailer `Cella-Renames`. To apply the table outside an upgrade:

```sh
pnpm cella align rename 20261223T1555-delete-issue-sync-counters           # report only
pnpm cella align rename 20261223T1555-delete-issue-sync-counters --write   # apply to the tracked files
```

## Manual steps

1. Run `pnpm generate`: it changes the check on `sync_incidents.reason` (`wrong_books` is `wrong_counters`) and the side effects create `delete_due_tenant`. Replace the check statement and add the function drop as `data.sql` says.
2. A stored LTI connection key holds `mintedAt` inside its encrypted JSON, which is `generatedAt` and which no SQL can rewrite. Seed a development database again; a deployed app registers its LTI connections again.
3. An app that calls the four operations by SDK name or mocks them by operation id (`vi.mock`, a test's route list) gets the new names from the table; read what it changed with `git show` on the rename commit.
4. Not caught by the compiler: the app's own prose and logs. The rule `replaced-word` of `pnpm cella style` lists each of the app's own lines with `mint`, `counted signal`, `spread window` (a `jitter window`) or `lost case` (a `full reset`); pick the verb by what is made or deleted. The rule leaves `books` alone, since an app may own the word as an entity's name: `git grep -n -i -w "books"` lists the lines that mean sync counters.
5. Not caught by the compiler: an app's own SQL, runbooks or dashboards that hold `wrong_books`, `remove_due_tenant` or the bench result id `books` (`sync-counters`).
6. Kept as they were: UI components and locale keys with "Remove", the event `auth.factor_removed`, the `*-removed` email templates and the tenant "removal" words. An app changes none of them for this alignment.

## Verify

```sh
pnpm generate   # a second run reports the migration unchanged
pnpm check
pnpm test:registry
```
