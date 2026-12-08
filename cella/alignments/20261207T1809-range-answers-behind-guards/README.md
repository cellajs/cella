---
breaking: true
clientCacheBump: true
caughtBy: compiler
grep: rangeKeyParameter, x-range-key, rangeKey, issueRangeKey, xCache
---

# Shared range answers run after the guards, and the range key goes

An app's product list route with `sharedRangeAnswers` drops `parameters: [rangeKeyParameter]`, and its `query.ts`
drops the `rangeKey` it took in `registerEntityQueryKeys` and the `x-range-key` header it sent with `headers`. Change
frames no longer carry `rangeKey`.

## What & why

A kept range answer ran ahead of the guards for any request carrying a frame's key, which outlived its holder's
access and ignored roles. `createXRoute` now runs `xCache` after `xGuard` and before `xRateLimiter`, and
`sharedRangeAnswers` keeps an answer per tenant, organization, type, the requester's own read class and URL.
`readClassOf` hashes the roles held in the organization, the system role and the scope mask, which decide the read scope.

## Blast radius

Apps with a route that copied attachment's `sharedRangeAnswers` setup, or that read `rangeKey` from a change frame.
Bumps `clientCacheVersion`. No lens, no database change. An app that never copied the shared range answers is
unaffected.

## Run

No script: manual.

## Manual steps

1. Each app list route that lists `xCache: [sharedRangeAnswers(...)]` drops `parameters: [rangeKeyParameter]` and its import.
2. Each app `query.ts` whose `registerEntityQueryKeys` reader takes `rangeKey` drops it and the `headers: { 'x-range-key': rangeKey }` it passed.
3. Each app reader of a change frame's `rangeKey` (a bench client, a test) drops it: a range fetch is a plain request.
4. An app that sets its own `clientCacheVersion` raises it by one.

## Verify

```sh
pnpm sdk
pnpm check
```
