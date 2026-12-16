---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: getAllDecisions
---
<!-- review:reviewed by:flipvanhaaren (2026-12-16, 424247fd) -->

# Type parameters nobody passed are gone, and `getAllDecisions` is two functions

`RequiredConfig` takes no type parameter, `getAllDecisions` is `getDecision` for one row and `getDecisionsPerRow` for several, and a few generics lost a parameter that only restated its constraint. The type check names each app site: no codemod.

## What & why

A type parameter that no caller passes, or that appears once in a signature, is written as its constraint: 14 of them, `RequiredConfig<T>` among them. `getAllDecisions` was one overloaded function for two uses. The hierarchy types (`AncestorChannelType`, `HomeChannelType`, `NullableAncestorType`) are aliases of versions that take the parent map, which a type test now runs against a deeper hierarchy.

## Blast radius

An app that augments or extends `RequiredConfig` with a type argument, calls `getAllDecisions` (permission tests mostly), or passes an explicit type argument to `useFormWithDraft`, `isListPage`, `isPagedList`, `patchRow` or `writeAnsweredRow`. No runtime change, no database change, no `clientCacheVersion` bump.

## Run

No script: manual.

## Manual steps

1. `RequiredConfig<...>` becomes `RequiredConfig`. `ConfigStringArrays` is gone: write the config's own array type.
2. `getAllDecisions(policies, access, row)` becomes `getDecision(policies, access, row)`, and with a list of rows `getDecisionsPerRow(policies, access, rows)`. A test imports both from `shared/testing/policies`.
3. `useFormWithDraft<Values, Context>` takes the form values alone. `isListPage(data)` and `isPagedList(data)` take no type argument and answer a page of `unknown` rows: check or parse a row before reading it. `patchRow` and `writeAnsweredRow` take no type argument.
4. A route built by `createXRoute` no longer types `getRoutingPath()`: read the route's `path`.

## Verify

```sh
pnpm check
```
