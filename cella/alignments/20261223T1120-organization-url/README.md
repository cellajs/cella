---
breaking: true
clientCacheBump: false
caughtBy: tests
generate: true
grep: $tenantId, tenantId.$organizationSlug, /$organizationSlug, organizationSlug, shortLinkPath, linkCodePathname, productShortLink, checkSlug, checkIn, slug=true, resolveChannelBySlug
---
<!-- review:unreviewed -->

# An organization opens at `/@slug`, its slug is unique across tenants, and a short link is `/+code`

Move the app's own route files from `routes/_app/$tenantId.$organizationSlug/` to `routes/_app/@{$organizationSlug}/`
(the same under `routes/embed/`), and write `/@{$organizationSlug}/...` wherever the app names an organization path:
`routes-config.app.tsx`, `createFileRoute`, `getRouteApi`, `<Link to>` and its `params` (no `tenantId`). A short link is
`/+{linkCode}`. Run `pnpm generate` and put `data.sql` on top of the generated migration.

## What & why

The first character of the first path segment says what a path is: `@` an organization, `+` a short link, a letter or
digit an app page or service path. A slug holds neither mark, so no word is reserved. `organizations.slug` is lowercase
and unique across tenants (`organizations_slug_key`), a UUID-shaped slug is rejected, and `listOrganizations` takes an
exact `slug`, which `organizationLayoutBeforeLoad` uses. A bare `/acme/...` redirects to `/@acme/...` when no app page
starts with that word.

## Blast radius

Every app: its route files, links and tests, and one migration that renames duplicate, mixed-case and UUID-shaped
organization slugs. Stored `/{tenantId}/{slug}/...` and `/{code}` URLs return not found. The deploy engine's Caddyfile
must match the `+` form.

## Run

No script: manual.

## Manual steps

1. Outside the repo, before the first deploy. Upgrade `@cellajs/cli` to a release whose `@shortLink` matcher equals `shortLinkPath` (`shared/src/short-link.ts`, the `/+code` form). Until then `cella/tests/proxy-contract.test.ts` fails.
2. Caught by `routes/-organization-path.test.ts`. `git mv` each app route file out of `_app/$tenantId.$organizationSlug/` and `embed/$tenantId.$organizationSlug/` into `@{$organizationSlug}/`. A file left behind keeps a route whose first segment is a param, which takes every organization path and short link.
3. Caught by the compiler. Route ids and paths read `/@{$organizationSlug}/...`: `createFileRoute('/_app/@{$organizationSlug}/<page>')`, `getRouteApi(...)`, `to="/@{$organizationSlug}/..."` with `params={{ organizationSlug }}`, and each channel type's `path` in `routes-config.app.tsx`.
4. Not caught by the compiler. No app page may start with `@` or `+`, and a URL the app builds in a string (an email, an MCP tool, a test, a driver script) uses `/@{slug}/...` and `/+{linkCode}`; `productShortLink` builds the second.
5. Caught by the compiler. `resolveChannelBySlug` takes `findInCache(idOrSlug)`, `detailQueryOptions(id)` and `fetchBySlug(slug)`, which returns the channel or undefined. It lowercases the param and throws `notFound()` on a miss while online.
6. Caught by the compiler. A `SlugFormField` passes `checkIn={{ entityType: 'organization' }}`, or `{ entityType, organizationId }` for a channel below the organization. The backend's `slugIsFree`, `checkSlugOp` and `generateUniqueSlugs` take a `SlugLookup` (`{ entityType, organizationId }` below the organization). `checkSlug` (`POST /organizations/{organizationId}/channels/~check-slug`) takes channel types below the organization only.
7. Not caught by the compiler. `getOrganization` reads by id alone: a caller of `?slug=true` calls `listOrganizations({ query: { slug } })`. `checkOrganizationSlug` tells a signed-in user whether a slug is free in any tenant; the check, a create and a rename share `organizationSlugCheckLimiter`, 200 an hour for each actor.
8. Not caught by the compiler. Run `pnpm generate` (once, with `hints.json` and the hints of the other schema alignments of the upgrade) and put `data.sql` at the top of the generated migration.
9. Optional. Under the Vite dev server the slugs `fs`, `id`, `vite` and `react-refresh` do not open, since Vite serves `/@fs/`, `/@id/`, `/@vite/` and `/@react-refresh` itself. A build is not affected.

## Verify

```sh
! git ls-files 'frontend/src/routes/**' | grep -F '$tenantId'
! git grep -nE "to=\"/\\\$tenantId|/\\\$tenantId/\\\$organizationSlug" -- frontend/src
pnpm check
pnpm --filter frontend exec vitest run src/routes
pnpm --filter ./cella exec vitest run tests/proxy-contract.test.ts
```

On each deployed database, before the release, list the organizations the migration renames:

```sql
SELECT id, slug FROM organizations o
WHERE slug <> lower(slug) OR slug ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
   OR EXISTS (SELECT 1 FROM organizations d WHERE lower(d.slug) = lower(o.slug) AND d.id <> o.id);
```
