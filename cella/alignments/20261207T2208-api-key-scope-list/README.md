---
breaking: true
clientCacheBump: true
caughtBy: nothing
generate: true
grep: scopes: null, apiKey.scopes, full_access, accessScopes.allows
---

# A key stores its scope list, and `null` means a session

A key issued with `scopes: 'all'` stores `accessScopes.all` as it stands at issue, and `api_keys.scopes` is `NOT NULL`
after a backfill. The `ApiKey` wire type's `scopes` is a list, never `null`, and a service actor's `scopes` is typed as a
list: `null` on an actor means a session and nothing else.

## What & why

`all` was stored as `null`, which the mask read as unmasked: a key made for one export gained write on every entity
type an app added later. `issueApiKey` in `backend/src/modules/service-accounts/operations/issue-api-key.ts` expands
`all` at issue, and the column refuses a null.

## Blast radius

Breaking: a migration with a hand-written backfill, a narrower SDK type, `clientCacheVersion` rises by one. A key
issued with `all` reaches an entity type added after it only through a new key, and as a scoped key it reads an
organization without `included.counts`.

## Run

No script: manual.

## Manual steps

1. Run `pnpm generate`, and put the statement of `data.sql` at the top of the generated migration with the app's own `accessScopes.all` in its array (print it with `pnpm --filter backend exec tsx -e "import {accessScopes} from 'shared'; console.log(accessScopes.all)"`).
2. Each app read of a key's or a service actor's `scopes` that treats `null` as full access reads the list; each app frontend that shows a label for a `null` key scope drops that branch.
3. Each app test or seed that inserts an `api_keys` row gives it `scopes`.
4. An app that sets its own `clientCacheVersion` raises it by one.

## Verify

```sh
pnpm check
```

After the migration, `SELECT count(*) FROM api_keys WHERE scopes IS NULL` answers 0, and a key created with
`scopes: 'all'` lists every scope in `GET .../service-accounts/{id}/api-keys`.
