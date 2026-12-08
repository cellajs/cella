---
breaking: true
clientCacheBump: true
caughtBy: nothing
grep: ctx.var.memberships, actor.bindings, tenantStatus, setServiceActor, tenantsRefusingActor, status !== 'active'
---

# The request holds only the memberships of tenants that serve it

`ctx.var.memberships` and `actor.bindings` now hold the same rows: those of tenants that serve the request now. A
suspended, deleted or expired tenant, or one whose sign-in policy refuses the session, is left out, and the request
holds nothing of it. An app handler that read `ctx.var.memberships` for every row finds the admitted rows alone, an
app's own SQL that joins a user's memberships filters on the admitted tenants, and an app's own tenant status check
composes `tenantRefusal`.

## What & why

The rule "does this tenant serve this actor now" had six copies, and `userGuard` kept two membership lists, so a
suspended tenant's people, invitations and stream reached its members on user-level routes. `tenantRefusal` and
`servingTenantWhere` in `backend/src/modules/tenants/tenant-serving.ts` hold the rule; `setAdmittedUserActor` and
`setAdmittedServiceActor` in `backend/src/middlewares/guard/admitted-bindings.ts` build the admitted list for every
actor kind, each asking `admissionRefusal`. A tenant route's 403 names no status: a tenant that serves no one answers
the plain `forbidden`, and only the sign-in policy answers `sso_required` with its connection.

## Blast radius

Breaking in behaviour for app code that reads `ctx.var.memberships` expecting rows of a refused tenant, joins
memberships in SQL for the signed-in user, checks `tenant.status` itself, or reads `tenantStatus` from a tenant
route's 403. `setServiceActor` is async. Bumps `clientCacheVersion`. No database or lens change. An app that never
customized these is unaffected.

## Run

No script: manual.

## Manual steps

1. Each app read of `ctx.var.memberships` or `actor.bindings` that expected a tenant the request may not act in finds none. Where the app refuses for that tenant, it calls `admissionRefusal` and throws `tenantRefusalError` with the answer.
2. Each app query that joins `memberships` for the signed-in user filters on the tenant ids of `ctx.var.memberships`, or adds `servingTenantWhere(<table>.tenantId)` where no request holds them.
3. Each app check of `tenant.status !== 'active'` or `expiresAt` composes `tenantRefusal(tenant)`; an app federation entry checks its connection with `connectionServes(connection)`.
4. Each app call of `setServiceActor` awaits it.
5. Each app read of `tenantStatus` on a tenant route's 403 goes: the 403 of a suspended, deleted or expired tenant carries `resource` alone.
6. An app that sets its own `clientCacheVersion` raises it by one.

## Verify

```sh
pnpm check
```

Suspend a tenant while a member is signed in: `GET /me/memberships`, `GET /tenants/-/organizations`, `GET /users?q=`
and `GET /me/invitations` answer nothing of it, and an app route of your own that lists per membership answers nothing
of it either.
