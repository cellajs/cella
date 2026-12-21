---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: authorizeDocument, AccessDenied, Access denied, partialBlocksToFragment
---
<!-- review:unreviewed -->

# The Yjs relay trusts the token the API signs: edit rules live in `authorizeYjsEditor` alone

Delete an app-changed copy of `yjs/src/tests/integration/permissions.test.ts`, and drop the `4003` "Access denied"
expectation from an app-changed `revocation.test.ts`. A rule an app added to the relay's own check moves into
`authorizeYjsEditor`. A call to `partialBlocksToFragment` drops its first argument, the editor.

## What & why

`yjs/src/data/permissions.ts` (`authorizeDocument`) is gone. The relay sets a socket's document from the verified
token claims, which `authorizeYjsEditor` signs from the entity row, and never reads memberships or the row itself. The
close codes `AccessDenied` (4003) and `Unavailable` (4503) are gone from `yjsCloseCodes`. Edit rights were decided at
token mint, at relay connect and at materialize, by two different `Access` builders; one gate is easier to keep right.

## Blast radius

Apps that changed the relay's permission tests (tracy swaps the test role) or its permission check. A `// fork:` rule
in `authorizeYjsEditor` (projectcampus) now covers every gate. No wire change for the API, no `clientCacheVersion`
bump, no database change.

## Run

No script: manual.

## Manual steps

1. Delete `yjs/src/tests/integration/permissions.test.ts` if the app kept a changed copy.
2. In an app-changed `revocation.test.ts`, delete the reconnect that expected `4003`: a socket now closes at the expiry of its last token.
3. Move any app rule from `yjs/src/data/permissions.ts` into `backend/src/modules/yjs/operations/authorize-yjs-editor.ts` as a `// fork:` edit.
4. Call `partialBlocksToFragment(blocks, fragment)`: the shared headless editor converts for the backend too.

## Verify

```sh
pnpm --filter yjs-relay ts
pnpm check
```
