---
breaking: false
clientCacheBump: false
generate: true
grep: tenantRead, withActorRef
---
<!-- review:reviewed by:flipvanhaaren (2026-12-16, 07364c29) -->

# Product tables get planner statistics, and a nested read runs without a savepoint

An app runs `pnpm generate` for a migration that tells Postgres an organization's rows share its tenant. A `tenantRead`
inside an open tenant transaction now runs in that transaction itself, and `executeNamed` names a lookup's statement.

## What & why

Postgres took `tenant_id` and `organization_id` for independent, expected too few rows, and read a small organization
whole for the first page of a list. The `planner_statistics` block fixes the estimate. A nested read saves the savepoint's
two round trips. `executeNamed` (`#/db/prepared`) has Postgres plan a lookup once per connection, and
`withActorRefs` keeps a writer's name and picture for 10 seconds.

## Blast radius

Every app: one migration, no API or cache change. Code that catches a database error of a nested read and goes on in the
same transaction finds that transaction ended; catching an `AppError` works as before.

## Run

No script: manual.

## Manual steps

1. Run `pnpm generate`: it writes one side-effects migration with a `CREATE STATISTICS` and an `ANALYZE` per product table.
2. Read each `catch` around a `tenantRead` or `getValidProduct` inside `tenantWrite` or `tenantRead`: it rethrows what is no `AppError`.
3. Optional: run the app's own lookups by id, those most requests make, through `executeNamed`, and leave its lists as they are.
4. An app that writes a user's or service account's name or picture itself calls `invalidateCache.user` or `invalidateCache.serviceAccount` after the commit.

## Verify

```sh
pnpm generate   # a second run reports no changes
pnpm check
pnpm test
```
