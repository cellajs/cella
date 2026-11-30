---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: context.organization, organizationLayoutBeforeLoad
---

# The organization layout's route context holds ids

App code that reads `context.organization` from the organization layout's route context reads `context.organizationId`
and takes the row from the query cache: `cachedOrganizationName(match.context)` in a `head`, `organizationQueryOptions`
in a component or a `beforeLoad`.

## What & why

`organizationLayoutBeforeLoad` returns `{ organizationId, tenantId }`, not the organization row. A row in the route
context stays as it was when the route loaded, so a `head` showed the old name after a rename. The row lives in
the query cache, which a rename updates.

## Blast radius

Breaking for an app route nested under `$tenantId.$organizationSlug` that reads `context.organization`, and for code
that finds the organization match with `'organization' in context`. The typecheck flags typed reads; an `in` check it
does not. No lens, database or `clientCacheVersion` change.

## Run

No script: manual.

## Manual steps

1. Replace `context.organization.id` and `context.organization?.id` with `context.organizationId`.
2. In a `head`, replace `context.organization?.name` with `cachedOrganizationName(match.context)` from `~/modules/organization/route-logic`.
3. Where the row is needed, read it through `organizationQueryOptions(context.organizationId, context.tenantId)`: `useSuspenseQuery` in a component, `queryClient.query({ ...options, staleTime: 'static' })` in a `beforeLoad`.
4. Replace a `'organization' in context` match check with `'organizationId' in context`.

## Verify

```sh
pnpm check
```
