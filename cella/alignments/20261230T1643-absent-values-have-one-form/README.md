---
breaking: true
clientCacheBump: true
caughtBy: compiler
grep: html).nullable(), servedSessionColumns
generate: true
---
<!-- review:unreviewed -->

# A product description is never null, and four more values have one absent form

Write `''` where a product row or mock has `description: null`, drop `.nullable()` from a product's description in the app's body schemas, check a nullable date before `dateShort`, `dateStamp`, `dateFull` or `DateTooltip`, and read `token.signed` for an upload token's `params` and `signature`. Port `data.sql` into the generated migration.

## What & why

A value that is absent in two ways makes every reader check both. The product column `description` is `NOT NULL` and empty by default, and so is a channel's generated `path`. `UploadToken` has `signed: { params, signature } | null`. The date formatters take a date and return a string. `connectionId`, `ipHash`, `ipSubnetHash`, `ipAsn`, `steppedUpAt` and `steppedUpVia` left the session response, and `connectionId` the service account response: no client read them.

## Blast radius

Breaking for an app with product modules, its own calls of the date formatters, or a client of these responses. `clientCacheVersion` rises, and the migration fills null descriptions. Descriptions of users and of an app's channels stay nullable.

## Run

No script: manual.

## Manual steps

1. Run `pnpm generate`, then put `data.sql` at the top of the new migration. It fills the null descriptions of every product table, and sets `path` to `NOT NULL`, for which drizzle-kit writes no statement.
2. Product mocks, seeds and tests: `description: null` is `description: ''`.
3. Body schemas of a product: `description: z.string().max(maxLength.html).nullable()` loses `.nullable()`. The compiler does not find each one, and a null that passes fails at the database.
4. A nullable date: check it where it is shown, `date && dateShort(date)`.
5. A test that mocks `getUploadToken` returns `{ signed: { params, signature } }`, or `{ signed: null }` for a server without cloud upload.
6. `patchCollaborativeDescription` takes the entity's `id` and `organizationId` alone.
7. `mockChannelColumns` throws for a channel without an `organizationId` in `channelIds`.

## Verify

```sh
pnpm sdk
pnpm check
pnpm test:registry
git grep -n "html).nullable()" -- backend/src/modules   # channels only
```
