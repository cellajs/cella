---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: face, ButtonText, tieBreaker, keyPrefix, after-commit, forUpdate
---

# Backend types and names tidied

`ResourceRef.face` is `type`, `EmailButton` takes its label as `children`, `getOrderColumns` requires `tieBreaker`
and `getRateLimiterInstance` requires `keyPrefix`. `spendHandoffToken(ctx, spend)` takes its context first, and
`spendCookieToken`'s `'after-commit'` is `'by-caller'`. `findInvitationToken` loses `forUpdate` to
`lockInvitationToken`, `SsoSignInFacts` loses `subject`, and `authorizationUrl` requires `codeVerifier`.

## What & why

A union's discriminant is `type`, and a prop is camelCase. An option every caller passes is required: an order
without a tie-breaker is not deterministic, and limiters without a key prefix share one store. A context is the
first parameter, and a lock is a function of its own. `'by-caller'` says who deletes the cookie; a sign-out spends
without a transaction. `stampGrantSignIn` takes an `AuthMethod`, and `revokeApiKey` an `ActorId` as `revokedBy`.

## Blast radius

raak and projectcampus call all of these from template files the upgrade replaces, except raak's
`task-queries.ts`, whose `getOrderColumns` call passes no `tieBreaker`. No database, lens or `clientCacheVersion`
change; emails render byte for byte the same.

## Run

No script: manual.

## Manual steps

1. An own `getOrderColumns` call passes its unique column as `tieBreaker`. A call whose `append` ends in that column, as raak's `task-queries.ts` (`asc(tasksTable.id)`), builds its `orderBy` array without the helper: a `tieBreaker` sorts before `append` and would end its `displayOrder` ties.
2. An own `getRateLimiterInstance` call passes a `keyPrefix` no other limiter uses.
3. An own `ResourceRef` literal or read takes `type` where it had `face`.
4. An own `<EmailButton ButtonText={label} href={href} />` becomes `<EmailButton href={href}>{label}</EmailButton>`.
5. An own `spendHandoffToken({ ..., txCtx })` becomes `spendHandoffToken(txCtx, { ... })`; without a transaction it passes `{ var: { db: baseDb } }`, never a request's `ctx.var.db`.

## Verify

```sh
git grep -nE "face: '(mcp|api)'|ButtonText|'after-commit'" -- backend shared   # no output
pnpm check
```
