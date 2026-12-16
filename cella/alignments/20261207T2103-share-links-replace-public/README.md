---
breaking: true
clientCacheBump: true
caughtBy: nothing
generate: true
grep: publicRead, publicReadGrants, PublicReadGrants, publicCascadeHandlers, PublicCascadeRules, publicColumn, presignPublicAttachmentUrls, getPublicPresignedUrlsOp, widePublicGrants, channel_too_large, forShare, channelShareLink, productShareLink, ChannelShareLink, ProductShareLink, LinkedChannel, LinkPreview, linkPreviewPage, findChannelByCode, channelCodesTable, channel_codes, next_channel_code, assign_channel_code, productNumberMovesTable, product_number_moves, findMovedEntityId, findLinkedAttachment, findAttachmentHost, publiclyServedTenant, publicSharingTenantKinds, channelCodeLength, previewChannelLink, previewProductLink, RowConditionName, visitorViews
---
<!-- review:reviewed by:flipvanhaaren (2026-12-16, ef30792a) -->

# Sharing is a link to one product row: public channels, public rows and channel codes go

No channel or product row is public, and no channel has a code. A product type that keeps a link declares
`visitorView()` in `shared/config/permissions-config.ts`, spreads `shareColumns()` and `shareConstraints()` into its
table, and in its backend module mounts `shareHandlers`, and `visitorHandlers` with a `VisitorView`. `publicRead()`,
`publicReadGrants`, `publicColumn`, `publicCascadeHandlers`, `channelShareLink`, `productShareLink` and a channel's
`code` are gone. `pnpm generate` with `hints.json` and `data.sql` drops the `public`
columns, `channel_codes`, `product_number_moves` and every channel's `code`. The deploy engine's Caddyfile must match
the 12-character link first.

## What & why

A `public` flag let anyone read a channel or row: placement copied it from the home channel, a cascade rewrote it under
a row cap, and code outside the engine read it as permission. A channel's 7-character code named it in a second short link. A share is
now a 12-character code on one product row, which `~share` writes and `~unshare` ends, and the engine opens that row to
a visitor who presents it, nothing more. Colleagues share the app URL.

## Blast radius

Every app: one destructive migration, and `clientCacheVersion` rises. An app that declared `publicRead()` loses
anonymous browse of channels and rows, its public routes and pages and their indexed pages. Every existing short link
(`/{code}`, `/{code}/t42`, an app's `/t/{id}`) answers 404. No lens.

## Run

No script: manual.

## Manual steps

Each step says whether the compiler finds its sites; the others take the `grep` list.

1. Outside the repo, before the first deploy. The deploy engine's Caddyfile in `@cellajs/cli` sends only a 7-character `/{code}` to the API's `/links`. Upgrade `@cellajs/cli` to a release whose `@shareLink` matcher equals `shareLinkPath` (`shared/src/share-link.ts`, the 12-character form). Until then `cella/tests/proxy-contract.test.ts` fails, and in production a share link reaches the app's `index.html` and opens nothing, while an old 7-character link reaches the API and answers 404. The Vite dev proxy and the service worker read `shareLinkPath` and need nothing.
2. Not caught by the compiler. Before you migrate, list the rows each table holds with `public = true` that should stay reachable: the migration drops the column and nothing maps a public row onto a share. After the deploy, a member who may update such a row shares it with `~share`, which gives it a new link. A public channel has no successor: its members share its product rows one at a time.
3. Caught by the compiler. In the app-owned `shared/config/permissions-config.ts`, export `visitorViews` from the `configurePermissions` result beside `policyMatrix` and `accessScopes`, and drop `publicReadGrants`. Replace each `publicRead()` with `visitorView()` (destructured beside `channels`) on a product type that keeps a link, and delete it on a channel type, where `visitorView()` throws: a link opens one product row. Call `visitorView()` in `case 'attachment'`: the template's `attachments` table carries the share columns, and the migration's verify refuses a table with them whose type declares no visitor view (`share-undeclared:<table>`). A tenant kind with `publicSharing: false` refuses `~share`.
4. Caught at migrate. For each product type of the app that keeps a link: spread `...shareColumns()` into its table and `...shareConstraints('<table>', table)` into its index list (`#/db/utils/share-columns`), `...mockShareColumns()` into its insert mock (`#/mocks/mock-entity-columns`), and drop its `publicColumn` spread. The verify refuses a declared type without the columns (`share-column:`, `share-code-unique:`, `share-check:`).
5. Caught at load. For each such type, declare a `VisitorView` (`#/modules/entities/visitor-view`), copied from `attachment-visitor-view.ts`: its `schema` holds what a visitor reads, with no id but the row's own and its files', and leaves out a description's mentions and embedded ids; `view(ctx, row)` fills it and `unfurl(view)` gives the link's title, description and image. In the type's `defineBackendModule`, mount `{ path: <its list's mount path>, app: shareHandlers('<type>', <type>Schema, <tags>) }` and `{ path: '/public/tenants/:tenantId/<plural>', app: visitorHandlers('<type>', <type>VisitorView, <tags>) }` (`#/modules/entities/share-handlers`), which add `~share`, `~unshare`, `open<Type>Share` and `presign<Type>ShareUrls`. Give its list query `shared: sharedQuerySchema` (`#/modules/entities/share-schema`), filter with `eq(table.shared, shared)`, and count no total while it filters.
6. Not caught by the compiler. For each such type, the app's frontend shows its share page and offers its share. Copy the attachment's `useSharedAttachment` and `useSharedAttachmentUrls` into the module's `query.ts`, which read through `open<Type>Share` and `presign<Type>ShareUrls` with `useVisitorQueryOptions` (`~/modules/share/visitor-reads`), and a view from `attachment-visitor-view.tsx` that renders `ShareOpensNothing` on a 404. Declare the view, lazily loaded, as `visitorView` in the module's `product`: without it the type's links open nothing on `/share/{tenantId}/{type}`. Give the row menu a share control, `ShareLinkForm` (`~/modules/share/share-link-form`) over two mutations of `~share` and `~unshare` copied from `useAttachmentShareMutation` and `useAttachmentUnshareMutation` (`share-attachment.tsx`), and show `ShareMark` in a column.
7. Caught by the compiler where code imports a removed name; a body field and raw SQL only by the `grep` list. Delete what reads or writes `public`: `onMutation: publicCascadeHandlers(...)`, a create that spreads `home.entity.public`, an op that sets `public` (a moderation op), mocks that set it, tests that grant `publicReadGrants` or `widePublicGrants`, a caller of `presignPublicAttachmentUrls`, and the `forShare` option of `resolveChannelInTenant` and `resolveEntity`. A body that still names `public` is stripped by its schema and writes nothing.
8. Not caught by the compiler. Delete the app's public routes and pages: routes that list or read rows by the flag, a public board, a public task list and page, a redirect such as `/t/{id}`, and the `frontend/src/routes/_public/` pages that call them. Each goes, or becomes a visitor view behind a share (steps 4 to 6). Keep the path `/share` free: a share link sends a browser on to `/share/{tenantId}/{type}#code=…` (`sharedRowUrl` in `shared/src/product-share-link.ts`).
9. Caught by the compiler for typed reads; a URL built in a string only by the `grep` list. Delete every reader of a channel's `code`: a `channelShareLink` or `productShareLink` in `defineBackendModule` and the preview ops behind them, a copy-link or QR control, an email or MCP tool that builds `/{code}` or `/{code}/t42`, a `code` passed to `mockChannelColumns`, and tests that read `channel_codes` or `product_number_moves`. A colleague's link is the app URL; a visitor's is the one `~share` answers.
10. Caught by the compiler. Move off the removed exports: `publicReadGrants`, `PublicReadGrants`, `publicCascadeHandlers`, `PublicCascadeRules`, `publicColumn`, `getPublicPresignedUrlsOp`, `widePublicGrants` (`shared/testing/wide-fixture`), `ChannelShareLink`, `ProductShareLink`, `LinkedChannel`, `LinkPreview`, `linkPreviewPage`, `findChannelByCode`, `channelCodesTable`, `productNumberMovesTable`, `findMovedEntityId`, `findLinkedAttachment`, `findAttachmentHost`, `publiclyServedTenant`, `publicSharingTenantKinds` and `channelCodeLength`. `ReadRules` and `PermissionCheckOptions` lose `publicGrants`, `ResolvedPlacement` and `permissionRowDataSchema` lose `public`, and the SDK's `presignPublicAttachmentUrls` goes while `previewChannelLink` and `previewProductLink` become `previewShareLink` and `previewLabeledShareLink`. Drop overrides of the error type `channel_too_large` from `error.app.json`.
11. Partly caught by the compiler. `RowConditionName` loses `'public'` and gains `'shared'`, never a policy cell: an app's own `switch` over it drops one case and adds the other. A create item or update op that names `shareCode`, `shared`, `sharedBy` or `shareEndsAt` no longer loads (`evolutionContract.product` throws): remove the field from the body schema. Every `onMutation` handler gets `before` and `after` without its table's secret columns (`MutationPayload`): a handler that read an app secret from a row reads it from its table. A column of the app's own named `*ShareCode` is secret by `secretColumnPattern`: list it in `secret-columns.app.ts` or `secretLookingColumns`.
12. Not caught by the compiler. Run `pnpm generate --hints "$(cat cella/alignments/20261207T2103-share-links-replace-public/hints.json)"`, with four more create hints of the same shape for each table of the app that gains the share columns and drops `public` in the same migration (`share_code`, `shared`, `shared_by`, `share_ends_at`). Put the two statements of `data.sql` at the top of the generated migration: without them, dropping `code` fails on each channel table's trigger. The migration destroys the `public` column of every channel and product table, the tables `channel_codes` and `product_number_moves`, and the column `code` of every channel table; it adds `share_code`, `shared`, `shared_by` and `share_ends_at` with the index `<table>_share_code_index` and the check `<table>_shared_check` on each shareable table. The side-effect migration adds `find_shared_row(code)`, executable by the runtime role alone: a provider whose runtime login is not `runtime_role` grants it there.
13. Not caught by the compiler. Read the app's code and tests for what behaves otherwise: a file URL signed under a share lives 15 minutes at most and never past `shareEndsAt`, so a visitor page signs again once one expires; `~share` on a row whose share ended writes a new code; `~unshare` works in an archived channel, which refuses a new share (`getValidProduct` takes `ignoreArchive` for ending one alone); a signed-out `presignAttachmentUrls` answers 401; `scrubUrl` hides the path segment after `/links/` in logs; `resolvePlacement` reads no row for a row homed in the organization and calls an injected `resolveHome` only with a channel below it; a numbered row that moves to another channel takes the next number there and never gets its old one back.
14. Not caught by the compiler. Where the app sets its own `clientCacheVersion`, raise it: entities lose `public` and channels `code` on the wire.

## Verify

```sh
pnpm generate --hints "$(cat cella/alignments/20261207T2103-share-links-replace-public/hints.json)"
pnpm --filter backend migrate
# The first lists no channel or product table, and the second answers two nulls: both link tables are gone.
psql "$DATABASE_ADMIN_URL" -c "SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = 'public' AND column_name IN ('public', 'code')"
psql "$DATABASE_ADMIN_URL" -c "SELECT to_regclass('channel_codes'), to_regclass('product_number_moves')"
# An old 7-character link answers 404 with the same page as a share code that never existed.
curl -s -o /dev/null -w '%{http_code}\n' "$API_URL/links/4k9qx2m"
pnpm --filter backend exec cross-env TEST_MODE=core vitest run tests/security/share-links.test.ts tests/security/share-visitor-read.test.ts tests/security/product-shares.test.ts
pnpm --filter backend exec cross-env TEST_MODE=full vitest run tests/integration/schema-verification.test.ts
pnpm check
```
