---
breaking: true
clientCacheBump: false
caughtBy: tests
grep: xScope, xTool, actorGuard, serviceGuard, tokenGuard, toOrganizationResponse, included.counts
---
<!-- review:reviewed by:flipvanhaaren (2026-12-16, c9c83eec) -->

# A route's declared scope is enforced at the route

`createXRoute` refuses at load a route that an API key or access token reaches (`actorGuard`, `serviceGuard`,
`tokenGuard`, `ltiToolGuard`) without `xScope` or `xTool`, and places `scopeGuard` after the guard that sets the actor:
a scoped key or token that covers none of the route's scopes answers 403 `forbidden` with `reason: 'insufficient_scope'`.
An `xScope` list means any one of its scopes. A scoped key or token gets an organization without `included.counts`.

## What & why

`xScope` filled the OpenAPI security and nothing else, so a route that counted rows with its own SQL served a key of
any scope, `~link-keys` took a read key for a write, and `include=counts` served member and product counts to an
`organization:read` key. `scopeGuard` in `backend/src/middlewares/guard/scope-guard.ts` enforces the declaration.

## Blast radius

Breaking for an app route a key or token reaches: the API refuses to boot until it declares a scope, and a key outside
the scope now gets 403 where a list answered an empty page or a 404. Its guards decide what reaches it: a `security`
of its own that lists sessions alone changes nothing. An app that never added key-reachable routes is
unaffected. No database change.

## Run

No script: manual.

## Manual steps

1. Each app route whose `xGuard` accepts an API key or access token declares `xScope` with the scope of the entity type it answers, write for anything but a read, or a list of alternatives; an MCP tool route declares `xTool`.
2. Each app test that expected a 404 or an empty list for a key outside a route's scope expects 403 `forbidden` with `reason: 'insufficient_scope'`.
3. Each app client that reads `included.counts` of an organization with a scoped key or token reads them with a session.

## Verify

```sh
pnpm check
```

Start the API: it boots. A key with `attachment:read` alone answers 403 `insufficient_scope` on
`POST .../attachments/{id}:link-keys`, and `GET .../organizations/{id}?include=counts` with an `organization:read` key
answers without `included.counts`.
