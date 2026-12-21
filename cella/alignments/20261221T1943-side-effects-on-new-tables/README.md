---
breaking: true
clientCacheBump: false
caughtBy: tests
grep: getLeastPrivilegedRole
generate: true
---
<!-- review:unreviewed -->

# The side effects run on a table the same migration created

Run `pnpm generate`: `backend/drizzle/side-effects.sql` gives a table with a publication row filter its full replica identity before the publication names it. The template's tests sign in a plain member with `hierarchy.getLeastInviteRole('organization')`, so an app drops its own edits for `participant`.

## What & why

The publication filters drafts on `published_at`. Postgres refuses every update of such a table until it has its full replica identity, which the migrate step set after the commit. The numbering backfill therefore failed with `cannot update table` in a database built from an app's own or squashed baseline, and for a new numbered product type with drafts. `memberRole` was `participant` in an app with a channel below the organization, and that role reads none of its rows.

## Blast radius

Every app: one generate that rewrites `side-effects.sql`, with no schema change. A database that migrated before gets no lock from it. No wire or `clientCacheVersion` change.

## Run

```sh
pnpm generate
```

## Manual steps

1. Run `pnpm generate`, with no hints, and commit `backend/drizzle/side-effects.sql`. It writes no migration folder.
2. Drop a `// fork:` edit of `backend/scripts/migrations/20-product-numbering.migration.ts` that skips the backfill when no row waits for a number.
3. Drop the app's edits that replace `getLeastPrivilegedRole` with `getLeastInviteRole` in `backend/tests/fixtures.ts`, `backend/tests/security/bundles.test.ts`, `shared/src/testing/member-policy.ts` and the two Yjs suites `permissions.test.ts` and `revocation.test.ts`, and the edits of `backend/tests/sign-in/sso.test.ts` that go with them.
4. A test of the app that means a plain member of the organization takes `memberRole` from `backend/tests/fixtures.ts`. One that means the role an SSO sign-in or an LTI launch gives keeps `getLeastPrivilegedRole`.

## Verify

```sh
pnpm generate && git status --porcelain -- backend/drizzle   # no line on the second run
pnpm --filter backend exec cross-env TEST_SUITE=full vitest run tests/integration/schema-verification.test.ts
pnpm check
```
