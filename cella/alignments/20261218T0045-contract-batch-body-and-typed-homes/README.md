---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: updateItemSchema, batchUpdateBodySchema, homeFieldsSchema, HomeChannel
---
<!-- review:unreviewed -->

# The product contract gives the batch update body, and home fields carry their keys

A product contract returns `batchUpdateBodySchema` in place of `updateItemSchema`. `homeFieldsSchema('<type>')` returns its fields under the product's own id column keys, and `HomeChannel` takes the product type.

## What & why

Each product wrapped the contract's `updateItemSchema` in `batchUpdateBodySchema` itself: the contract now does it, as it owns the rule that a batch row takes no block field. `homeFieldsSchema` answered a `Record<string, …>`, so a create item's type held no home key and a typo in one compiled. Its keys are now typed from the hierarchy: optional for a nullable ancestor, required otherwise. `resolveRowHome` answers `HomeChannel<T>`, whose `type` and `entity` are those of the product's own homes.

## Blast radius

Backend product modules: each `batchUpdateBodySchema(<name>Contract.updateItemSchema)`, code that reads a home key off a parsed create item through a cast, and a copy of these helpers. No wire shape or database change.

## Run

No script: manual.

## Manual steps

1. Replace `batchUpdateBodySchema(<name>Contract.updateItemSchema)` with `<name>Contract.batchUpdateBodySchema`, and drop the import.
2. Where a create operation reads `item.<home>Id` through a cast or a `Record` view, read the typed key.
3. A create item built by hand in TypeScript names the key of each home that is not nullable.
4. A module's own copy of `homeFieldsSchema`, of `refineHomeIds` or of the `ResolvedHome` type goes: use the template's.
5. A cast of `home.entity` or `home.type` after `resolveRowHome` goes.
6. A test that calls `homeFieldsSchema` with an injected hierarchy annotates its result `Record<string, z.ZodType<string | undefined>>`.

## Verify

```sh
grep -rn "updateItemSchema" backend/src   # none
pnpm check
```
