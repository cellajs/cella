---
breaking: true
clientCacheBump: false
caughtBy: tests
grep: CREATE FUNCTION, CREATE OR REPLACE FUNCTION, CREATE TRIGGER, CREATE OR REPLACE TRIGGER, CREATE CONSTRAINT TRIGGER, allImmutabilityTables, allAdminOnlyWriteTables, allImmutabilityFunctionsSQL, immutableKeysTriggerName, adminOnlyWriteTriggerName, adminOnlyTruncateTriggerName, membershipRuleTriggers, deletionQueueTriggers, replacedStorageTriggers, assignNumberFunctionName
generate: true
---
<!-- review:unreviewed -->

# Functions and triggers are written through one kit, and the release rejects any other

An app emitter under `backend/scripts/migrations/` writes each function with `functionSql` and each trigger with
`triggerSql` from `backend/src/db/sql-objects.ts`. The release check reads the side-effects file for the functions and
triggers it creates, and reports any other one in `public` as `function-unexpected` or `trigger-unexpected`. One that an
earlier release left behind takes a hand-written drop in the generated folder.

## What & why

`functionSql` writes a function with its owner, `REVOKE ALL ... FROM PUBLIC` and, on a `SECURITY DEFINER`, a search
path of `pg_catalog, pg_temp`; `triggerSql` writes `CREATE OR REPLACE TRIGGER` or a deferred constraint trigger. Every
name is quoted and `public.`-qualified. `verifyDatabase(db, migrationsFolder)` checks every definer in `public`, and
each created trigger for its presence, its function and that it fires. An emitter that sets these by hand forgets one,
and a function stays callable by `PUBLIC`.

## Blast radius

Apps with an emitter of their own that creates a function or a trigger, a test that imports a removed name, or a
database that holds a function or trigger no side effect creates. No fork has such an emitter today. Tests may still
create a function whose name starts with `test_`.

## Run

No script: manual.

## Manual steps

1. Caught by the inherited test setup (`function-unexpected:<signature>`, `trigger-unexpected:<table>.<trigger>`). In each app emitter, replace a raw `CREATE FUNCTION` with `functionSql({ name, params, returns, language, security, body })` and a raw `CREATE TRIGGER` with `triggerSql({ name, table, event, forEach, function })`, as `10-deletion-queue.migration.ts` does.
2. A definer passes `security: 'definer'` and qualifies every table in its body with `public.`: its search path holds `pg_catalog` and `pg_temp` only. `security: 'unpinnedInvoker'` is for a trigger function that runs once per row and nothing else.
3. Caught by the compiler. `allImmutabilityTables`, `allImmutabilityFunctionsSQL` and the three trigger name helpers are replaced by `immutabilitySql(tenantTables)`; `allAdminOnlyWriteTables` is the name list `adminOnlyWriteTables`; `membershipRuleTriggers`, `deletionQueueTriggers`, `replacedStorageTriggers` and `assignNumberFunctionName` are deleted. A test that needs a trigger's name reads it from `createdObjects(sql)`.
4. A test that creates a function in `public` names it `test_<what>`: the test setup drops those of a stopped run before it verifies.
5. Run `pnpm generate`: it rewrites `backend/drizzle/side-effects.sql`. Every table with a `tenant_id` and no rule of its own gets a trigger that keeps `tenant_id` fixed.
6. Not caught before a deploy. A function or trigger that an earlier release created and no side effect creates now fails the release, which rolls back whole. List them with the query under Verify on each deployed database, and put a `DROP FUNCTION IF EXISTS <signature>` or `DROP TRIGGER IF EXISTS <name> ON <table>` for each at the top of the generated migration. `data.sql` of [tenant-keys-in-one-helper](../20261222T1000-tenant-keys-in-one-helper/README.md) drops the template's one, `apply_count_deltas`.

## Verify

```sh
pnpm generate   # a second run reports no change
pnpm check
pnpm test:registry
```

On each deployed database, as the owner, this returns no row once the new side effects ran, or only the functions the
generated migration drops before they run:

```sql
SELECT p.oid::regprocedure FROM pg_proc p
WHERE p.pronamespace = 'public'::regnamespace
  AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_proc'::regclass AND d.objid = p.oid AND d.deptype = 'e')
  AND p.proname NOT IN (<the function names in backend/drizzle/side-effects.sql>);
```
