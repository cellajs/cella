---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: channelSlugConstraints, slugTaken, checkSlugAvailable, checkSlugsAvailable, generateUniqueSlugs, findInCache, _slug_key
generate: true
---

# Channel slugs are unique per tenant, and every slug check takes the tenant

`channelColumns` no longer makes `slug` unique: each channel table spreads `...channelSlugConstraints('<table>', table)`
into its constraint list, the key `<table>_tenant_id_slug_key` on `(tenant_id, slug)`. `slugTaken`,
`checkSlugAvailable`, `checkSlugsAvailable` and `generateUniqueSlugs` take a `SlugLookup`, `{ entityType, tenantId }`
for a channel or `{ entityType: 'user' }`. Run `pnpm generate` with `hints.json`: migrating refuses a channel table
without the key.

## What & why

A global unique on `slug` and slug checks without a tenant told any tenant another's channel names: `~check-slug`
answered 409 for a slug of any tenant, and create and rename refused it as `slug_exists`. Every channel URL names its
tenant, so a slug needs to be unique inside it alone. `99-verify` fails `unique-tenant-slug:<table>` for a channel table
without the key and `unique-slug:<table>` for one with a unique key on `slug` alone.

## Blast radius

Every app: one migration per channel table, which drops `<table>_slug_key` and adds `<table>_tenant_id_slug_key`. App
code that checks a channel slug stops compiling. User slugs stay unique across tenants. No lens or `clientCacheVersion`
change.

## Run

No script: manual.

## Manual steps

1. Spread `...channelSlugConstraints('<table>', table)` from `#/db/utils/channel-columns` into the constraint list of each app channel table.
2. Pass `{ entityType: '<type>', tenantId }` to each `slugTaken`, `checkSlugAvailable`, `checkSlugsAvailable` and `generateUniqueSlugs` call for a channel type, with the tenant the row is in or goes into (`ctx.var.tenantId` behind `tenantGuard`), and `{ entityType: 'user' }` for a user slug.
3. Generate the migration with the hints of `hints.json` plus one create hint per app channel table, `{ "type": "create", "kind": "unique", "entity": ["public", "<table>", "<table>_tenant_id_slug_key"] }`: `cd backend && pnpm tsx scripts/generate.ts --name tenant_channel_slugs --hints '<hints as one line>'`. No hand-written SQL: neither statement can fail on existing rows, since slugs unique across tenants are unique inside each. The new key's index builds under a table lock: a large channel table holds its reads and writes for the build.
4. Make each `findInCache` an app passes to `resolveChannelBySlug` compare the tenant beside the slug, as `findOrganizationByIdOrSlug` does: two tenants may now hold one slug. The typecheck does not catch it.

## Verify

```sh
pnpm generate
pnpm --filter backend exec cross-env TEST_MODE=full vitest run tests/integration/schema-verification.test.ts
pnpm check
```
