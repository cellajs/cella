---
breaking: true
clientCacheBump: false
caughtBy: nothing
grep: resolveNonNullAncestors, resolveHomeId, resolvePath, rowToCheckFrom, UserActor, findGrantSignIn
---
<!-- review:unreviewed -->

# A missing column throws where it read as a valid answer

A row that lacks a parent id column, a draft row without `publishedAt` and a user without a recorded sign-in method now fail visibly. Each used to pass as a row homed higher up, a published row or a proven sign-in.

## What & why

A narrowed select or a forgotten field gave a wrong permission or location with no error. `null` keeps its meaning everywhere; only an absent column throws.

- `resolveNonNullAncestors`, `resolveHomeId` and `resolvePath` throw for a row without an ancestor id column. CDC fills `null` for a change written before the migration that added the column.
- The permission engine throws for a row of a drafting type without `publishedAt`, also when the row to check has no `fields`. A row that no grant reaches is still denied without it.
- `UserActor` requires `authMethod` and `connectionId`. `anonymousGuard` rejects a user whose `authMethod` is `null`.
- `findGrantSignIn` returns `undefined` for a grant that is gone.
- A share check throws for a shared row without `deletedAt` or `shareEndsAt`.

## Blast radius

App code that selects a few columns and passes the row to one of these functions, and app tests with hand-built rows. An access token whose grant recorded no sign-in method gets a 403 on routes without a tenant until the user consents again. No database, wire or cache change.

## Run

No script: manual.

## Manual steps

1. Give each row passed to `resolveNonNullAncestors`, `resolveHomeId` or `resolvePath` every ancestor id column, `null` where it has none. Caught by the compiler where the call writes the entity type as one literal ([ancestor-ids-required](../20261229T0712-ancestor-ids-required/README.md)), not for a union of types or a plain `string`. Two shapes broke apps:
   - A placement that holds one id, such as `{ projectId }` for a row that also has `organizationId`: `git grep -nE '(resolveNonNullAncestors|resolveHomeId|resolvePath)\('`.
   - A row built from a `resolveRowHome` result, whose `columns` leave out `organizationId`: `git grep -n 'resolveRowHome('`.
2. Not caught by the compiler. Pass `fields` to `rowToCheckFrom` for a type that declares drafts: `git grep -n 'rowToCheckFrom('`. A row that does not exist yet passes `{ publishedAt: true }`.
   - The channel create of such a type, `requireCanCreate(ctx, rowToCheckFrom('project', { organizationId }))`, gave a member a 500. The create check now fills `publishedAt`: `git grep -n 'requireCanCreate('` finds the calls, which need no `fields`.
3. Caught by the compiler. Code that builds a `UserActor` sets `authMethod` and `connectionId`, `null` where no sign-in is at hand.
4. Not caught by the compiler. A later release that adds a channel type to the hierarchy bumps `appConfig.clientCacheVersion`: rows cached before it lack the new id column.

## Verify

```sh
pnpm check
pnpm test
```
