---
breaking: true
clientCacheBump: false
caughtBy: tests
roots: backend/src, frontend/src, shared/src, cdc/src, yjs/src
---
<!-- review:reviewed by:flipvanhaaren (2026-12-16, 3f406084) -->

# A promise nobody awaits says so

CI now runs `pnpm lint:types`, which refuses a call of an async function that is neither awaited, returned, caught nor marked `void`. The codemod puts `void` before each such call in app code, and one manual step reads the callees it touched. The legal subjects' text components also moved out of `legalConfig`.

## What & why

Work nobody awaits was started three ways: `void fn()`, `fn().catch(log)` and a bare `fn()`. A forgotten `await` looked like a deliberate one, and eight bare calls lost a failure. Biome's `noFloatingPromises` now runs as an error from `biome.types.jsonc`, a config no editor loads, in `pnpm lint:types` and in the `lint` job of `ci.yml`. Stories are exempt.

## Blast radius

Every app file that starts a promise without awaiting it: mutation callbacks with `invalidateQueries`, handlers with `navigate`, effects. The codemod changes no behaviour. No `clientCacheVersion` bump, no database change. `pnpm check` does not run the rule: CI does.

## Run

```sh
pnpm cella align run 20261214T1723-bare-promises                                          # report only
pnpm cella align run 20261214T1723-bare-promises -- rewrite backend/src frontend/src    # apply
```

## Manual steps

1. Read each call the codemod marked whose callee is the app's own function. One that awaits outside a `try` can reject: give the call a `.catch`, or let the function catch its own failure. TanStack's `invalidateQueries` and the router's `navigate` need no reading.
2. A bare call in a test usually misses an `await`: add it where the test means to wait.
3. Run `pnpm biome check --write`: a line the prefix made too long is wrapped.
4. A legal subject the app added to `legalConfig` in `frontend/src/modules/legal/legal-config.ts` moves its `component` entry to `legalTextComponents` in `legal-text-components.ts`, whose `satisfies` names a subject that lacks one. The config imports no text any more, which ends an import cycle.

## Verify

```sh
pnpm lint:types
pnpm check
```
