---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: 10-rls.migration, 10-unlogged.migration, unloggedTables, _side_effects, DROP TRIGGER IF EXISTS
generate: true
---
<!-- review:unreviewed -->

# The side effects are one file

`pnpm generate` writes the triggers, functions and publication to `backend/drizzle/side-effects.sql`, over the file it wrote before. It writes no new `_side_effects` folder. Run it once and commit the file.

## What & why

Every change to a trigger wrote a 43 KB folder, in the template and in each app. Applying it dropped and created 40 triggers and repeated 28 `ALTER TABLE` statements, which held the strongest lock on 34 tables until the migration ended. That is now 4 tables:

- A trigger is replaced in place (`CREATE OR REPLACE TRIGGER`), which lets readers pass.
- The migrate step sets a table's owner, replica identity and `UNLOGGED` only where the verify finds a difference.
- The migrate step runs the file after the folders, in their transaction, when its text differs from the one the database holds.

`10-rls.migration.ts` produced nothing more and is `backend/scripts/db/runtime-privileges.ts`. `10-unlogged.migration.ts` is gone: `appUnloggedTables` still names an app's tables. A migration now waits 5 s for a lock, where it waited 30 s. CI fails when the committed migrations differ from what `pnpm generate` writes.

## Blast radius

Every app: one generate. An app with `// fork:` lines in `10-rls.migration.ts` or with side-effect producers of its own has steps below. The `_side_effects` folders in `backend/drizzle/` stay until the next squash: a database built from nothing still applies them in order.

## Run

```sh
pnpm generate
```

## Manual steps

1. Before the upgrade merge, an app with `// fork:` lines moves the file: `git mv backend/scripts/migrations/10-rls.migration.ts backend/scripts/db/runtime-privileges.ts`. Its imports follow.
2. In each `*.migration.ts` of the app, replace `DROP TRIGGER IF EXISTS x ON t;` plus `CREATE TRIGGER x` with `CREATE OR REPLACE TRIGGER x`. A constraint trigger keeps the drop: PostgreSQL replaces none in place.
3. Remove `OWNER TO admin_role`, `REPLICA IDENTITY FULL` and `SET UNLOGGED` lines for tables from the app's producers. Keep the owner line of a table a definer trigger of the same producer writes.
4. A hand-written migration that names a trigger of the side effects must pass on a database without it: after a squash, a database built from nothing runs the side effects last. `ALTER TABLE t DISABLE TRIGGER USER` names none.
5. Run `pnpm generate` and commit `backend/drizzle/side-effects.sql`.

## Verify

```sh
pnpm generate && git status --porcelain -- backend/drizzle   # no line
pnpm check
pnpm test:registry
```

A deploy of an older release runs that release's side effects again, where it used to run nothing. A deploy that waits over 5 s for a lock fails and names the session that holds it: deploy again.
