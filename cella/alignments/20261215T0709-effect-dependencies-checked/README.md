---
breaking: true
clientCacheBump: false
caughtBy: compiler
---
<!-- review:reviewed by:flipvanhaaren (2026-12-16, 0f2c6a31) -->

# The build refuses an effect that misses a dependency

`frontend/vite.config.ts` sets the React compiler's `validateExhaustiveEffectDependencies: 'missing-only'`, so `pnpm --filter frontend build` and the dev server refuse a `useEffect` that reads a value it does not list. Each such effect in app code either takes an effect event (`useEffectEvent`) for what it must not re-run on, or lists the value.

## What & why

An effect that reads a value it does not list runs with a stale one, and the compiler can now prove which values are missing. The template's own effects were fixed in the same change. A dependency the effect must not re-run on goes through `useEffectEvent`. A `*Ref` from `useLatestRef` is not read as a ref by the compiler: listing it re-runs nothing, since it never changes.

## Blast radius

Every app with effects of its own, and an app that kept a fork of a file the template deleted with such an effect (`focus-trap.tsx`, `swap-morph.ts`, `render-external-editor.tsx`). `pnpm check` does not run the compiler: the build does. No database or cache change.

## Run

No script: manual.

## Manual steps

1. Run `pnpm --filter frontend build`. Each failure names a file and the values an effect misses; the build stops after a few files, so run it again until it passes.
2. For a value the effect must not re-run on (a callback prop, a value read once at mount), move the reading code into `const onX = useEffectEvent(...)` and call it from the effect.
3. For a value whose change must re-run the effect, or one that never changes (`navigate`, a setter, a `*Ref` from `useLatestRef`), add it to the dependency list.
4. A fork of a file the template deleted (`focus-trap.tsx`, `swap-morph.ts`, `render-external-editor.tsx`) is deleted with its last importer, or fixed like any other site.

## Verify

```sh
pnpm --filter frontend build
pnpm check
```
