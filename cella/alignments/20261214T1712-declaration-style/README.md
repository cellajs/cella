---
breaking: true
clientCacheBump: false
caughtBy: tests
---
<!-- review:reviewed by:flipvanhaaren (2026-12-16, f2da2ef8) -->

# One way to declare a shape, a function member and an array

Biome now refuses an object shape written as a `type` alias, a function member written as a method, an `Array<T>` and a class field that nothing reassigns without `readonly`. An app's `pnpm check` fails on its own files until four Biome commands rewrite them.

## What & why

Object shapes were an `interface` 86% of the time and a `type` the rest, with no meaning in the choice. Four rules are errors in `biome.jsonc`: `useConsistentTypeDefinitions`, `useConsistentMethodSignatures`, `useConsistentArrayType` and `useReadonlyClassProperties`. Five more that the template already met are errors too: `noEnum`, `noNamespace`, `noRedundantTypeConstituents`, `noDuplicateTypeConstituents` and `noUselessAwait`.

## Blast radius

Every app file with a type declaration. Type positions only: no runtime change, no `clientCacheVersion` bump, no database change.

## Run

No script: Biome rewrites the files. `pnpm check` applies safe fixes alone, and these four are unsafe fixes.

```sh
pnpm biome lint --write --unsafe --only=style/useConsistentArrayType
pnpm biome lint --write --unsafe --only=style/useReadonlyClassProperties
pnpm biome lint --write --unsafe --only=style/useConsistentMethodSignatures
pnpm biome lint --write --unsafe --only=style/useConsistentTypeDefinitions
pnpm biome check --write
```

## Manual steps

1. Run `pnpm ts` after each command. An error names a type that needs its old form.
2. A type passed where `Record<string, unknown>` or a library type with an index signature is expected stays a `type`: an interface has no index signature. Put `// biome-ignore lint/style/useConsistentTypeDefinitions: <reason>` above it.
3. A function member a registry holds for any row or props stays a method, under `// biome-ignore lint/style/useConsistentMethodSignatures: <reason>`: a property's parameter is checked strictly, a method's is not.
4. A type that adds fields to another is `interface X extends A { ... }`. The template's `type X = A & { ... }` aliases were rewritten; an app's own follow where it serves the app.

## Verify

```sh
pnpm check
```
