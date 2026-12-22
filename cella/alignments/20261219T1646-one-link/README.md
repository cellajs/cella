---
breaking: true
clientCacheBump: true
caughtBy: compiler
generate: true
grep: shareCode, share_code, shareConstraints, shareCodeLength, shareLinkPath, productShareLink, presentShareCode, shareLinkLimiter, spreadSecretColumns, share-links
---
<!-- review:unreviewed -->

# A row has one link: a share opens its short link to visitors, and the share code goes

Upgrade `@cellajs/cli` to a release whose `@shortLink` matcher equals `shortLinkPath` before the first deploy. Run
`pnpm generate --name one_link` and append `data.sql` to the migration it writes. Drop `...shareConstraints()` from each
shareable table, take `linkCode` where a visitor view took `shareCode`, and raise the app's own `clientCacheVersion`.
Every short link and share link in use stops working: each product row draws a new link code of 14 characters.

## What & why

A shared row had two links, its short link and a share link with a secret `shareCode`, and people could not tell them
apart. A row now has one link. `linkCode` has 14 characters from the database's strong generator, `~share` sets
`shared`, and the engine opens the row to a visitor who presents its link code while `shared` holds. `shareCode`,
`shareConstraints` and `spreadSecretColumns` are gone, and the backend module `share-links` is `short-links`.

## Blast radius

Every app: one migration that drops `share_code` and redraws every `link_code`, a CLI upgrade before the first deploy,
and `clientCacheVersion` rises. Existing links stop working, and a shared row stays shared under its new link. Every
reader of a row holds the code that opens it once it is shared.

## Run

No script: manual.

## Manual steps

1. Outside the repo, before the first deploy. Install an `@cellajs/cli` release whose Caddyfile matcher `@shortLink` equals `shortLinkPath` (`shared/src/short-link.ts`), in place of step 1 of [link-codes-and-numbering](../20261218T1404-link-codes-and-numbering/README.md). Until then `cella/tests/proxy-contract.test.ts` fails, and in production a short link reaches the app's `index.html`.
2. Caught by the compiler. Delete `...shareConstraints('<table>', table)` from each shareable table of the app. `...shareColumns()` stays, and holds `shared`, `sharedBy` and `shareEndsAt`.
3. Caught at migrate. Run `pnpm generate --name one_link`, with no hints. It drops `share_code`, `<table>_share_code_index` and `<table>_shared_check` of each shareable table, and sets the length and the default of every `link_code`.
4. Not caught by the compiler. Append `data.sql` to the end of that migration. It drops and adds `link_code` on every table that holds one, which draws a new code for each row: without it a row keeps a code of 10 characters, which the proxy sends to the app's `index.html`.
5. Caught by the compiler. A visitor view of the app takes `linkCode` from `VisitorViewProps` and sends `{ linkCode }` in the body of `open<Type>Share` and `presignAttachmentShareUrls`.
6. Caught by the compiler. Renames: `shared/share-link` is `shared/short-link` and `shareLinkPath` is `shortLinkPath`; `productShareLink` (`shared/product-share-link`) is `productShortLink` (`shared/product-short-link`); `presentShareCode` is `presentLinkCode`; `shareLinkLimiter` is `sharedReadLimiter`; `ctx.var.shareCode` is `ctx.var.linkCode`. `shareCodeLength`, `shareCodePattern` and `spreadSecretColumns` have no successor.
7. Caught by the compiler. `backend/src/modules.app.ts` imports `#/modules/short-links/short-links-module` where it imported `#/modules/share-links/share-links-module`.
8. Caught by the compiler. A share dialog of the app passes `link={productLink(type, row)}` to `ShareLinkForm`, and its `share` prop answers nothing the form reads. The keys `c:share.copy_link` and `c:share.link` are gone, `c:share.create_link` is `c:share.with_anyone`, `c:share.link.text` is `c:share.text` and `c:share.without_end` is `c:share.anyone`.
9. Not caught by the compiler. An entry of `common.app.json` under one of those keys takes its new name. A test, a seed or raw SQL of the app that wrote `shareCode` or `share_code` writes `shared: true` and presents the row's `linkCode`.
10. Not caught by the compiler. An app table with a `shareCode` column of its own lists it in `appSecretColumns` (`backend/src/db/secret-columns.app.ts`): `spreadSecretColumns` redacted it in logs, and nothing does now.
11. Not caught by the compiler. Where the app sets its own `clientCacheVersion`, raise it: a cached row holds a link code that no row holds after the migration.
12. Not caught by the compiler. Tell the app's people before the deploy: every link copied before it opens nothing, and the link of a shared row is the row's own link, which opens to anyone again whenever the row is shared again.

## Verify

```sh
pnpm generate --name one_link
cat cella/alignments/20261219T1646-one-link/data.sql >> "$(ls -d backend/drizzle/*_one_link)/migration.sql"
pnpm --filter backend migrate
# Answers no row for each product table: every row drew a code of fourteen characters.
psql "$DATABASE_ADMIN_URL" -c "SELECT link_code FROM attachments GROUP BY 1 HAVING count(*) > 1 OR link_code !~ '^[0-9][a-z0-9]{13}$'"
# Answers no row: no table holds a share code.
psql "$DATABASE_ADMIN_URL" -c "SELECT table_name FROM information_schema.columns WHERE column_name = 'share_code'"
pnpm --filter backend exec cross-env TEST_SUITE=core vitest run tests/security/short-links.test.ts tests/security/share-visitor-read.test.ts tests/security/product-shares.test.ts
pnpm --filter backend exec cross-env TEST_SUITE=full vitest run tests/integration/schema-verification.test.ts tests/integration/rls-security.test.ts
pnpm --filter ./cella test
pnpm check
```
