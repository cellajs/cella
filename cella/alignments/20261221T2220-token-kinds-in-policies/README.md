---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: tokenKinds, TokenKind
---
<!-- review:unreviewed -->

# Token kinds live beside their policies

An app deletes `tokenKinds` from its `shared/config/config.default.ts`. Code that imports `TokenKind` from `shared`
imports it from `#/modules/auth/core/tokens/token-policies`, which now exports `tokenKinds` and `TokenKind`.

## What & why

`appConfig.tokenKinds` repeated the keys of `tokenPolicies` in `backend/src/modules/auth/core/tokens/token-policies.ts`,
and only the backend read it. The const tuple `tokenKinds` now sits beside `tokenPolicies`, and both the `tokens.kind`
column enum and `TokenKind` derive from it. `shared` no longer exports `TokenKind`, and `RequiredConfig` no longer
has the key.

## Blast radius

Every app: its `config.default.ts` holds a copy of the key, which `satisfies RequiredConfig` now rejects. The stored
column and its values do not change, so `pnpm generate` produces nothing. No wire or `clientCacheVersion` change.

## Run

No script: manual.

## Manual steps

1. `shared/config/config.default.ts`: delete the `tokenKinds: [...] as const` entry.
2. Replace `type TokenKind` imports from `shared` with `#/modules/auth/core/tokens/token-policies`.

## Verify

```sh
pnpm check
```
