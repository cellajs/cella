---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: presign-share-urls, presignAttachmentShareUrls
---
<!-- review:unreviewed -->

# One presign route signs the files of every shared type

`visitorHandlers` mounts only `~open-share`: the operations `presign<Type>ShareUrls` are gone, and `presignAttachmentShareUrls` signs the files of a shared row of every type, named by `entityType` in its body. An app sends the share's type, which `VisitorViewProps` now carries, in place of each call of a removed operation.

## What & why

Each type with a visitor view mounted its own `~presign-share-urls` with the same handler, body and answer: an app got one operation per shared type, also for a type that holds no files. The one route, `/share/tenants/{tenantId}/attachments/~presign-share-urls`, takes `{ shareCode, entityType, items }` and answers the share's 404 for a type whose module mounts no visitor view. `visitorRoutes` became `openShareRoute`.

## Blast radius

An app that shares a type other than attachment, renders a visitor view outside the template's `SharePage`, or posts to a share presign route from its own code or tests. An app that shares attachments alone is unaffected. No database change and no `clientCacheVersion` bump.

## Run

No script: manual.

## Manual steps

1. Each call of a removed `presign<Type>ShareUrls` calls `presignAttachmentShareUrls` with `entityType: '<type>'` in its body; a visitor view that shows attachments passes its `VisitorViewProps` to `useSharedAttachmentUrls`, which sends the type.
2. A test that posts to `/share/tenants/{tenantId}/<plural>:presign-share-urls` posts to `/share/tenants/{tenantId}/attachments:presign-share-urls` with `entityType` in the body, and its `vi.mock('sdk')` factory names `presignAttachmentShareUrls`.
3. Code that renders a visitor view outside `SharePage` passes it `entityType`.

## Verify

```sh
pnpm sdk
pnpm --filter backend test tests/security/share-visitor-read.test.ts
pnpm check
```
