---
breaking: true
clientCacheBump: false
caughtBy: compiler
---
<!-- review:reviewed by:flipvanhaaren (2026-12-16, 62adda28) -->

# Every package compiles with the same flags

The root `tsconfig.json` sets seven more flags for every package, and each package's `include` takes its config files. An app's own code may need a last `return`, an `override`, a class field in place of a constructor parameter property, or an object in place of an enum.

## What & why

`noImplicitReturns` and `noImplicitOverride` held for the backend alone. They move to the root beside `verbatimModuleSyntax`, `erasableSyntaxOnly`, `noUncheckedSideEffectImports`, `allowUnreachableCode: false` and `allowUnusedLabels: false`. `esModuleInterop`, `allowSyntheticDefaultImports`, `useDefineForClassFields` and `DOM.Iterable` go: TypeScript 6 sets them. The `rolldown`, `vitest` and Storybook config files are type checked for the first time.

## Blast radius

Every package of an app, in the type check only. No runtime change, no `clientCacheVersion` bump, no database change. An app that set its own `compilerOptions` in a package keeps them.

## Run

No script: manual.

## Manual steps

1. A function that returns a value on one path and falls off the end on another gets a last `return undefined;`, or a declared `: void` when no caller reads the value.
2. A member that overrides one of its base class takes `override`.
3. A constructor parameter property (`constructor(readonly name: string)`) becomes a declared field assigned in the constructor.
4. An `enum` becomes an `as const` object, a `namespace` a module.
5. An import of a type that lacks `type` gets it: `pnpm lint:fix` writes it.
6. A package tsconfig of the app's own lists its config files in `include`, as the template's packages do.

## Verify

```sh
pnpm check
pnpm build
```
