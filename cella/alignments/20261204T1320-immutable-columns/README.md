---
breaking: true
clientCacheBump: false
caughtBy: nothing
grep: tenantsTable, actorsTable, sessionsTable, tokensTable, identitiesTable, emailsTable, passkeysTable, totpsTable, apiKeysTable, serviceAccountsTable, connectionsTable, oauthClientsTable, signingKeysTable, invitationsTable, ltiContextsTable, ltiResourceLinksTable, ltiInstallationsTable, deletedAt, bucketName, keys
generate: true
---

# Columns that say what a row is no longer change

Run `pnpm generate` after the upgrade, then read every app update of the tables in `grep`: the database refuses one
that breaks a rule of `backend/src/db/immutability-triggers.ts`. A tenant's `kind` is among them, so `updateTenant`
takes no `kind` and the tenant form has no kind field: an app that marked a tenant `test` through an update inserts it
as `test`. A product row's tombstone is never lifted, and a stored file key never changes.

## What & why

A `BEFORE UPDATE` trigger refuses a change of the columns that say what a row is, whose it is or what it proves, on
the auth, tenant and LTI tables of `columnRulesByTable` and on `invitations.email`. `revoked_at`, `redeemed_at` and a
product's `deleted_at` are written once, and `expires_at` of a session or an API key only moves earlier. A table that
stores files keeps `bucket_name` and each stored entry of `keys`. Why: application code alone kept them fixed.

## Blast radius

Breaking for an app whose own code or tests update a listed column, restore a deleted product row or rewrite a stored
file key: the write answers 500 and its log names the trigger as `pgConstraint`. Touches the database through the
side-effects migration. No lens, no cache bump.

## Run

No script: manual.

## Manual steps

1. Run `pnpm generate` and commit the new `backend/drizzle/<timestamp>_side_effects` folder.
2. Replace an update of a listed column with an insert that carries the value, or with a delete and an insert.
3. In a test that expires a session or an API key by update, move `expires_at` earlier, never later.
4. Give a test or seed tenant its kind at insert: `createTestOrganization(undefined, 'test')`.
5. Replace a restore of a deleted product row with a new row.

## Verify

```sh
pnpm generate
pnpm check
pnpm --filter backend test
```
