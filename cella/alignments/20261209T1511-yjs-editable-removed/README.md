---
breaking: true
clientCacheBump: false
caughtBy: compiler
---

# A product block no longer closes collaborative editing

`ProductModuleConfig` drops `yjsEditable`, and `requireDescriptionEditable` and the `YjsEditable` type go. An app that
closes collaborative editing of a row its user may still update refuses it in a `// fork:` edit of its copy of
`backend/src/modules/yjs/operations/authorize-yjs-editor.ts`, and refuses the API write in its own row writer.

## What & why

Only one app set `yjsEditable`, and no template entity does: a hook only an app fills grows the template per fork.
`authorizeYjsEditor` keeps its update check for the token, pull and push routes; `writeEachRow` and the yjs module's
`<type>.updated` handler check no more than the write's own operation does.

## Blast radius

Backend, caught by the compiler: a `product` block that sets `yjsEditable` fails the typecheck. projectcampus:
`item-module.ts` and its copy of `authorize-yjs-editor.ts`; its REST refusal `submission_deadline_passed` is its own and
stays. raak: nothing. No database, lens or `clientCacheVersion` change.

## Run

No script: manual.

## Manual steps

1. projectcampus: drop `yjsEditable` and the comment above it from `product` in `backend/src/modules/item/item-module.ts`; `submissionEditsBlocked` leaves its import there.
2. projectcampus: in `authorizeYjsEditor` of `backend/src/modules/yjs/operations/authorize-yjs-editor.ts`, below the `checkAccess` refusal, add a `// fork:` line that throws the same 403 `forbidden` when `entity.entityType === 'item' && (await submissionEditsBlocked(ctx, entity))`, importing `submissionEditsBlocked` from `#/modules/item/operations/update-item`.
3. A test of the app's own that set `yjsEditable` on `getProductModule('<type>')` drops it, with the cases that relied on it.

## Verify

```sh
git grep -n "yjsEditable" -- backend   # no output
pnpm check
pnpm -C backend exec cross-env TEST_MODE=core vitest run tests/submission-rules.test.ts
```
