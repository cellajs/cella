---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: getAllDecisions
---

# The raw engine and the bindings argument are test-only

`getAllDecisions` left the `shared` barrel, and `checkAccess`, `checkAccessPerRow` and `checkAccessPerActor` take no
`productBindings` argument. An app test imports `getAllDecisions` from `shared/testing/policies`, and one that checks
under bindings of its own calls `checksUnderBindings(bindings)` from the same file.

## What & why

Passing `[]` as the last argument of a check decided a bound row by its own cells, without its host, and
`getAllDecisions` sat on the barrel beside the checks that pass an actor. Both stay for tests only. The template's own
code also stops building an `Access` by hand: `accessFrom`, `withoutSystemAdmin` and `membershipActorVars` in
`backend/src/permissions/access.ts` build every one.

## Blast radius

Breaking only for app code or tests that import `getAllDecisions` from `shared` or pass bindings to a check: the
typecheck names each site. An app that only calls the checks sees no change. No database, lens or `clientCacheVersion`
change.

## Run

No script: manual.

## Manual steps

1. Import `getAllDecisions` from `shared/testing/policies` in a test; production code calls `checkAccess` or its siblings.
2. Replace `checkAccess(access, action, row, host, productBindings)` in a test with `checksUnderBindings(productBindings).checkAccess(access, action, row, host)`, and the same for the per-row and per-actor checks.
3. Where app code builds an `Access` object literal, take it from `accessFrom(ctx)`, or `withoutSystemAdmin(access)` for a check that grants a system admin nothing.

## Verify

```sh
pnpm check
```
