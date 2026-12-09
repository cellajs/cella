---
breaking: true
clientCacheBump: false
caughtBy: nothing
grep: routePath, req.param, httpInstrumentationMiddleware, req.json, req.query, setSignedCookie, getSignedCookie
---

# Hono 5: a middleware reads its own route after next()

The template moves to Hono 5. A middleware that reads `routePath(c)` or `c.req.param()` after `await next()` now gets
its own route (`*` for `app.use('*')`), never the handler's: read params before `next()`, and the handler's route with
`routePath(c, -1)`. `c.req.json()` returns `unknown` and the values of `c.req.query()` may be `undefined`, which the
typecheck reports. `c.json(undefined)` throws, and a thrown value that is no `Error` reaches `onError` as a 500.

## What & why

Hono 5 restores `c.req.routeIndex` when `next()` returns (hono#4424), a change its migration guide leaves out.
`@hono/otel` names its span after `next()`, so every request span read `GET *`: `backend/src/middlewares/app.ts` now
passes `spanNameFactory` and `getRoute` with `routePath(ctx, -1)`. The runtime adapters (`hono/bun` and the like),
`app.mount`, `c.req.routePath` and `c.req.matchedRoutes` are gone, which the typecheck reports.

## Blast radius

Apps with Hono middleware or handlers of their own. Cookies an app signed with `setSignedCookie` under Hono 4 no longer
verify and read as missing. No database change, lens or `clientCacheVersion` bump. An app without backend code of its
own has nothing to do.

## Run

No script: manual.

## Manual steps

1. In each app middleware, move a `routePath(c)` or `c.req.param()` read that follows `await next()` before it, or read the handler's route with `routePath(c, -1)`.
2. An app that mounts its own `httpInstrumentationMiddleware` passes `spanNameFactory` and `getRoute` as `backend/src/middlewares/app.ts` does.
3. Give each `c.req.json()` the typecheck reports a type parameter, or parse it with a Zod schema.
4. A handler that may answer `c.json(undefined)` answers `c.json(null)` or `c.body(null, 204)`.
5. An app that signs cookies with `setSignedCookie` expects every signed cookie to be set again after the deploy.

## Verify

```sh
pnpm check
pnpm docker:test && pnpm --filter backend test tests/request-id.test.ts
```

The span test passes: a request span is named after its route, such as `GET /me`, never `GET *`.
