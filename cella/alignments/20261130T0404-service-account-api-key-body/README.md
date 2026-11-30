---
breaking: true
clientCacheBump: false
caughtBy: compiler
---

# A service account's first key is `apiKey` in the create body, and a client from its metadata document is `cimd`

The `createServiceAccount` body names its optional first key `apiKey`, as the response does: an app's call sites and
tests that send `key: { name, scopes }` send `apiKey: { name, scopes }`. `clientKindOf` in
`backend/src/modules/oauth-server/adapter.ts` answers `cimd` for a client known by its metadata document, and the
client kinds are the tuple `oauthClientKinds` in `shared/oauth-consent`.

## What & why

The create body named the key `key` and its response `apiKey`: one name serves both. The OAuth
client kinds were inline unions in `ConsentDetails` and the adapter, with `unregistered` on one side and `cimd` on the
other for the same client; `oauthClientKinds` declares them once.

## Blast radius

Every app: the SDK's `CreateServiceAccountData` loses `key`, which the compiler flags. A script outside the app that
still sends `key` gets an account without a key: the body drops unknown fields. No database or cache change.

## Run

No script: manual.

## Manual steps

1. Rename `key` to `apiKey` in each `createServiceAccount` body the app sends, its tests included.
2. Compare `clientKindOf` with `'cimd'` where app code compared it with `'unregistered'`.

## Verify

```sh
pnpm sdk
pnpm check
```
