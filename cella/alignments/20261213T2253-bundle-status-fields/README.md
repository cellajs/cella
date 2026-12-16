---
breaking: true
clientCacheBump: true
caughtBy: compiler
generate: true
grep: readyAt, ready_at, getOwnBundle, bundle.deleted
---
<!-- review:reviewed by:flipvanhaaren (2026-12-16, f0161538) -->

# A bundle loses `readyAt`, its own `failure` and the status `pending`

A bundle starts as `building`, and code that read `bundle.readyAt`, `bundle.failure` or the status `pending` reads
`expiresAt`, the failed volume's `failure` and `building`. The create body's `channel` takes no `name`. `pnpm generate`
drops the two columns, and `data.sql` moves a stored `pending` to `building`.

## What & why

`readyAt` repeated `expiresAt` minus the retention, the bundle's `failure` repeated its failed volume's, and `pending`
differed from `building` by nothing a reader used. The server reads the channel's name from its row, so a client cannot
store another. `getOwnBundle` goes: every bundle read passes `getValidProduct`, where the policy's `read: 'own'` keeps a
bundle its creator's. No `bundle.deleted` security event is written.

## Blast radius

Every app: one destructive migration and a higher `clientCacheVersion`. An app that left the bundle module and its
export card alone has only its `security-event-types.ts` line and the migration.

## Run

No script: manual.

## Manual steps

1. Run `pnpm generate`, which drops `bundles.ready_at`, `bundles.failure` and `bundles_organization_id_created_at_index` and sets the status default to `building`, and put the statement of `data.sql` at the top of the generated migration: it moves each bundle stored as `pending` to `building`.
2. An app that changed `backend/src/modules/activities/security-event-types.ts` deletes its `'bundle.deleted': true;` line.
3. Caught by the compiler: a read of `bundle.readyAt` or `bundle.failure`, a `status === 'pending'`, a `channel.name` in a `createBundle` body, and an import of `getOwnBundle`.
4. Not caught by the compiler: an app's bundle policy needs `read: 'own'` for every role that creates one, or its bundles open to every reader of the organization.
5. Where the app sets its own `clientCacheVersion`, raise it.

## Verify

```sh
pnpm generate   # a second run reports no changes
pnpm check
pnpm --filter backend exec vitest run tests/security/bundles.test.ts
```
