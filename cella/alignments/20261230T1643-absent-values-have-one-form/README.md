---
breaking: true
clientCacheBump: true
caughtBy: compiler
grep: html).nullable(), servedSessionColumns, invalidateMemberQueries, InviteOutcome, declined_at
generate: true
---
<!-- review:unreviewed -->

# A product description is never null, and each absent value has one form

Write `''` where a product row or mock has `description: null`, drop `.nullable()` from a product's description in the app's body schemas, check a nullable date before `dateShort`, `dateStamp`, `dateFull` or `DateTooltip`, and leave a field out of a create body where it has no value. The compiler finds the rest. Port `data.sql` into the generated migration.

## What & why

A value that is absent in two ways makes every reader check both. These have one form now:

- **Columns:** the product column `description` and a channel's generated `path` are `NOT NULL`. `passkeys.transports` and `oauth_clients.requested_scopes` are `NOT NULL` with an empty list by default. `invitations.declined_at` is dropped: a declined row's `status_changed_at` holds the same moment.
- **Upload token:** `signed: { params, signature } | null`.
- **Stream frames:** a change has `range: { afterSeq, untilSeq } | null`. A signal leaves out `organizationId` and `subjectId` where it has none.
- **Invite outcomes:** a union on `outcome`. `resend` always has `invitedAt`, `declined` has `declinedAt` and `member` has `role`.
- **Attachment bodies:** a create body leaves out `groupId` and `convertedContentType`. The bodies that link or replace a file always carry `convertedContentType`, null without a converted file.
- **Permission rows:** `createdBy` is required, null for a row without an author. A row handed over without it was denied its `own` permission with no error.
- **Dates:** the formatters take a date and return a string.
- **Responses:** `connectionId`, `ipHash`, `ipSubnetHash`, `ipAsn`, `steppedUpAt` and `steppedUpVia` left the session response, `connectionId` the service account response, and `declinedAt` the caller's own invitations. No client read them.

## Blast radius

Breaking for an app with product modules, its own calls of the date formatters, its own reader of the stream, or a client of these responses. `clientCacheVersion` rises, and the migration fills the null descriptions and lists and drops one column. The local database of a browser upgrades itself to version 6. Descriptions of users and of an app's channels stay nullable.

## Run

No script: manual.

## Manual steps

1. Run `pnpm generate`, then put `data.sql` at the top of the new migration. It fills the null descriptions of every product table and the null lists, and sets `path` to `NOT NULL`, for which drizzle-kit writes no statement.
2. Product mocks, seeds and tests: `description: null` is `description: ''`.
3. Body schemas of a product: `description: z.string().max(maxLength.html).nullable()` loses `.nullable()`. The compiler does not find each one, and a null that passes fails at the database.
4. A nullable date: check it where it is shown, `date && dateShort(date)`.
5. A test that mocks `getUploadToken` returns `{ signed: { params, signature } }`, or `{ signed: null }` for a server without cloud upload.
6. A row handed to `rowToCheck` selects `createdBy`. `rowToCheckFrom` needs no change: without `createdBy` in its options the row has no author, and a create check fills in the actor.
7. An app's own stream reader or test: `change.range?.untilSeq` for `change.untilSeq`, and a signal without `organizationId` or `subjectId` has no such key.
8. An app's own caller of `batchCreateAttachments` leaves out `groupId`, `convertedContentType` and `linkCard` where it has none: a null is a 400.
9. An app's own query or test on `invitations.declinedAt` reads `status` and `statusChangedAt`. The API's invite outcome keeps its `declinedAt`.
10. `invalidateMemberQueries` takes an organization id, and `patchCollaborativeDescription` the entity's `id` and `organizationId` alone.
11. `mockChannelColumns` throws for a channel without an `organizationId` in `channelIds`.

## Verify

```sh
pnpm sdk
pnpm check
pnpm test:registry
git grep -n "html).nullable()" -- backend/src/modules   # channels only
```
