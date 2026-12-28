---
breaking: true
clientCacheBump: true
caughtBy: nothing
grep: batchResponseSchema(), BatchResponseEmpty, csvQuerySchema, presignedUrlsCap, StreamProductEvent, perRowActivityColumns, MeUser, RedeemedLink, organizationWithMembershipSchema, updatedMembershipSchema, nullableUserMinimalBaseSchema, tenantKindsParam, revokedBy
---
<!-- review:unreviewed -->

# A batch result has one name, a comma-separated param is an array, and copies of the contract are gone

A batch operation that returns no rows responds with `batchRejectionsSchema` and sends no `results`, and `batchResponseSchema` requires its item schema. A param declared with `csvQuerySchema` is an array in the SDK. `updateMembership` responds with `Membership`, without audit fields. Types and constants that repeated the OpenAPI contract by hand are deleted: an app reads them from `sdk` or `shared`.

## What & why

Hand-written schemas and types repeated the contract and had drifted from it.

- `BatchRejections` is one named component: `rejectedIds` and optional `rejectionReasons`.
- `csvQuerySchema` publishes an array with `explode: false`. The URL stays `?kinds=a,b`.
- A product activity event keeps `type`, `action`, `entityType`, `organizationId` and its `rows`.
- `serverOnlyColumns` applies to every table, by column name.
- The docs frontmatter has one schema, `docs-schema.ts`, checked in the Vite build.

## Blast radius

An app with its own batch operation, comma-separated param, product activity listener or docs pages, or an import of a deleted name. Bumps `clientCacheVersion`. No database change. A client outside the SDK gets no `results` from a row-less batch operation.

## Run

No script: manual.

## Manual steps

1. Caught by the compiler. A route with `batchResponseSchema()` responds with `batchRejectionsSchema` from `#/schemas`, and its operation returns no `results`.
2. Caught by the compiler. `BatchResponseEmpty` is `BatchRejections` from `#/schemas`; frontend code imports `BatchRejections` from `sdk`.
3. Caught by the compiler. An SDK call passes `['a', 'b']` where it passed `'a,b'` or `.join(',')`, for `include` and every param declared with `csvQuerySchema`.
4. Caught by the compiler. `presignedUrlsCap` is `presignBatchMax` from `shared/api-constants`.
5. Caught by the compiler. `StreamProductEvent` is `ProductActivityEvent` from `#/lib/activity-bus`. A listener reads channel ids from `event.rows`.
6. Caught by the compiler. `MeUser` is `User` and `RedeemedLink` is `GetRedeemedLinkResponse`, both from `sdk`.
7. Caught by the compiler. `ProductLocation` comes from `shared/notification-link`.
8. Caught by the compiler. `organizationWithMembershipSchema` is `organizationSchema`, `updatedMembershipSchema` is `memberMembershipSchema`, and `nullableUserMinimalBaseSchema` is `nullableActorRefSchema`.
9. Not caught by the compiler. An app table with a `revokedBy` column no longer serves it in a response.
10. Not caught by the compiler. A docs page with a frontmatter value the schema rejects stops `pnpm dev` and the build, with the file in the error.
11. Not caught by the compiler. A users page link with `?accounts=anonymous` reads `?includeAnonymous=true`.

## Verify

```sh
pnpm check
pnpm test
```
