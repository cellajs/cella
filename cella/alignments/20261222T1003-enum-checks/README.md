---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: snakeCase.table, pgTable, sessions_revocation_reason_check
generate: true
---
<!-- review:unreviewed -->

# Every table is built with `defineTable`, which gives each enum column a CHECK of its values

In each app table file, replace `snakeCase.table(` with `defineTable(` from `#/db/utils/define-table`; Biome names every
file that still imports `snakeCase` or `pgTable` from `drizzle-orm/pg-core`. Then run `pnpm generate`: each column
declared with `enum:` gets `<table>_<column>_check`, and a row that holds a value outside its list fails the migration.

## What & why

`varchar({ enum })` narrowed the TypeScript type only: the database stored any string. `defineTable`
(`backend/src/db/utils/define-table.ts`) wraps `snakeCase.table` and adds `CHECK (<column> IN (...))` per enum column,
unless the table writes a CHECK of that name itself, as the role checks do. The hand-written
`sessions_revocation_reason_check` is renamed `sessions_revoked_reason_check`. A raw write, a job or an old client can
no longer store a value the code has no branch for.

## Blast radius

Every app with a table of its own; tracy has the most. A list that comes from config (entity types, language codes,
auth methods, roles) now lives in the database too: changing it takes `pnpm generate`, which CI checks. No wire change.

## Run

No script: manual.

## Manual steps

1. Caught by Biome in `pnpm check`. In each app `*-db.ts`, replace `snakeCase.table(` or `pgTable(` with `defineTable(`, add `import { defineTable } from '#/db/utils/define-table';` and run `pnpm lint:fix`, which drops the unused import. Test files keep `pgTable`.
2. An app CHECK named `<table>_<column>_check` on an enum column replaces the generated one. Rename it when it checks something else than the column's values, as `sessions-db.ts` did.
3. Not caught. A test or seed that stores a value outside a column's list on purpose asserts the database's `23514` for it, or picks a listed value.
4. Run `pnpm generate`. Drizzle Kit writes a changed list as one `DROP CONSTRAINT ..., ADD CONSTRAINT ... CHECK` statement, which the generate step prints as `changes a CHECK`.
5. Not caught before a deploy. A deployed row that holds a value its list dropped fails the migration with `check constraint "<name>" of relation "<table>" is violated by some row`, and the release rolls back whole. `SELECT DISTINCT <column> FROM <table>` shows the values: put the value back in the list, or write an `UPDATE` or `DELETE` above that statement in the migration.

## Verify

```sh
pnpm generate   # a second run reports no change
pnpm check
pnpm test:registry
```

After the migration, as the owner, this counts one CHECK per enum column of the app's tables:

```sql
SELECT conrelid::regclass, conname FROM pg_constraint
WHERE contype = 'c' AND connamespace = 'public'::regnamespace AND conname LIKE '%\_check' ORDER BY 1, 2;
```
