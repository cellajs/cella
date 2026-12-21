---
breaking: true
clientCacheBump: false
caughtBy: compiler
---
<!-- review:unreviewed -->

# API keys have one kind: mintApiKey takes no argument

`mintApiKey()` takes no argument, and `ApiKeyKind` and `ParsedApiKey.kind` are gone (`backend/src/modules/service-accounts/helpers/api-key.ts`). App code that calls `mintApiKey('secret')`, such as a test that plants a key, drops the argument.

## What & why

API keys had a second kind, `publishable` (`pk`), that no code minted and `machineGuard` refused. It is deleted: every key is a secret key (`<app>_sk_live_…`), and `parseApiKey` reads only that shape. The key format is unchanged.

## Blast radius

Only an app whose own files call `mintApiKey` with a kind or read `ApiKeyKind` or `.kind` on a parsed key. Not breaking for stored keys; no database change and no `clientCacheVersion` bump.

## Run

No script: manual.

## Manual steps

1. Replace `mintApiKey('secret')` with `mintApiKey()` in app code.

## Verify

```sh
pnpm check
```
