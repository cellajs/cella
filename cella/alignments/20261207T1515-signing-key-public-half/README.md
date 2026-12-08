---
breaking: true
clientCacheBump: false
caughtBy: tests
grep: publicJwk, public_jwk
generate: true
---

# Signing keys keep no public column

Run `pnpm generate` after the upgrade: it drops `signing_keys.public_jwk`, which the template no longer writes, and
the keystore cannot mint a key while the NOT NULL column stays. App code that read `publicJwk` reads the public half
from `getPublicJwkSet` or `loadSigningJwks`.

## What & why

The in-process verifier derived its keys from `signing_keys.public_jwk`, a column the runtime role can insert. It now
derives each public key from the row's decrypted `privateJwk`, as the JWKS endpoint already did, and the column, its
immutability rule and its `secretLookingColumns` entry are gone. Why: a planted row verified tokens its writer signed.

## Blast radius

Breaking for every app: its own `backend/drizzle` holds the column until it generates. An app that reads `publicJwk`
gets a type error. Touches the database through a schema migration and the side-effects migration. No lens, no cache
bump.

## Run

No script: manual.

## Manual steps

1. Run `pnpm generate` and commit the new migration, `ALTER TABLE "signing_keys" DROP COLUMN "public_jwk"`, and the new `<timestamp>_side_effects` folder.
2. Replace a read of `signingKeysTable.publicJwk` with `getPublicJwkSet` for a verify, or `loadSigningJwks` for the keys.

## Verify

```sh
pnpm generate
pnpm check
pnpm --filter backend exec cross-env TEST_MODE=core vitest run tests/security/signing-key-rotation.test.ts
```
