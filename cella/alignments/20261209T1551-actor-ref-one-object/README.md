---
breaking: true
clientCacheBump: true
caughtBy: compiler
---

# A row's writer is one object again

`ActorRef`, the shape of `createdBy`, `updatedBy` and `deletedBy`, is one object: `kind` is `'user' | 'service_account'` and `slug` is `string | null` for both kinds. App code that reads `slug` as a string after checking `kind === 'user'` checks `slug` itself.

## What & why

`actorRefSchema` in `backend/src/schemas/actor-ref.ts` was a union on `kind`. The spec generator copied both branches into every nullable writer field, so the API docs listed each writer's fields twice, inline at 21 places. One object lists them once, and every writer field references `ActorRef`. `UserCell` takes a user without `slug`, which it never read.

## Blast radius

An app whose own code reads `ActorRef.slug` as a string after narrowing on `kind`. The values on the wire stay the same; the spec's shape changes, so `clientCacheVersion` goes up. No lens, no database change.

## Run

No script: manual.

## Manual steps

1. Where the typecheck flags an `ActorRef`'s `slug` as `string | null`, check `slug` for null, or link by `id`.
2. An app that sets its own `clientCacheVersion` bumps it.

## Verify

```sh
pnpm check
```
