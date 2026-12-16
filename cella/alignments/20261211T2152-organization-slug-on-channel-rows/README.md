---
breaking: true
clientCacheBump: true
caughtBy: compiler
grep: ancestorSlugs, AncestorSlugs
---
<!-- review:reviewed by:flipvanhaaren (2026-12-16, 28a1d18a) -->

# A cached channel row carries its organization's slug alone

`ancestorSlugs` leaves cached channel rows and `organizationSlug` takes its place: read `row.organizationSlug` where app
code read `row.ancestorSlugs?.organization`. The `AncestorSlugs` type is gone.

## What & why

Cache enrichment wrote a slug per ancestor onto every channel row, and only the organization's was ever read: no route
names another ancestor's slug. `frontend/src/query/lists/channel-enrichment.ts` now indexes organizations alone and
writes `organizationSlug` on the rows of the channels below them. A row whose organization no list holds carries no
slug, where the organization's id stood in before.

## Blast radius

App code and tests that read or build `ancestorSlugs`. The cached row shape changes, which the release's higher
`clientCacheVersion` covers. No database or API change. An app that never read the field does nothing.

## Run

No script: manual.

## Manual steps

1. Caught by the compiler. Replace `row.ancestorSlugs?.organization` with `row.organizationSlug`, and keep its `?? row.organizationId` fallback.
2. Caught by the compiler where the row is typed. A test row that sets `ancestorSlugs: { organization: '<slug>' }` sets `organizationSlug: '<slug>'`.
3. Not caught by the compiler. A test that expects an export to leave out `ancestorSlugs` expects it to leave out `organizationSlug`.
4. An app that sets its own `clientCacheVersion` raises it.

## Verify

```sh
pnpm check
pnpm test
grep -rn "ancestorSlugs" frontend/src
```

The last command prints nothing.
