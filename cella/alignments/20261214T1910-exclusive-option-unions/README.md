---
breaking: true
clientCacheBump: false
caughtBy: compiler
---
<!-- review:reviewed by:flipvanhaaren (2026-12-16, 27fea864) -->

# Options that exclude each other are a union

`NavItem`, `AuthAlternative`, `BackendQueue`, `HealthComponent`, `DropdownData` and the channel list filters refuse a value that sets two members of which one applies, or none of them. The type check names each app value to change: no codemod.

## What & why

Six types said "only when" in a comment where the type could: a nav item with an `href` and a `sheet` compiled and one of the two was ignored. Each is now a union keyed by the member that decides. `rateLimiter` takes the options of its mode alone, which replaces two throws at load.

## Blast radius

An app's nav items, sign-in alternatives, queues, `health.app.ts`, dropdowns opened by hand, hand-built channel list filters and limiters whose mode is a variable. A value that set exactly what applies compiles unchanged. No runtime change, no database change, no `clientCacheVersion` bump.

## Run

No script: manual.

## Manual steps

1. `NavItem`: exactly one of `action`, `href` and `sheet`.
2. `AuthAlternative`: exactly one of `href` and `onClick`.
3. `BackendQueue`: `work` only beside a `handler`.
4. `HealthComponent` in `backend/src/lib/health.app.ts`: each component sets `checkedVia`: `'local'` for a check the API runs itself, `'push'` with `ageMs` for a service's report, `'probe'` with `latencyMs` for an active check.
5. `DropdownData`: a dropdown that passes `popupClassName` sets `kind: 'menu'`. A panel ignored the class.
6. Channel list filters built by hand set `readsAs` (`'organization'`, `'member'` or `'own'`); filters from `resolveChannelListFilters` are unchanged.
7. A `rateLimiter(mode, ...)` call whose `mode` is a variable branches on `'limit'`: a budget's options and an outcome mode's options no longer mix.

## Verify

```sh
pnpm check
```
