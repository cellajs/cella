---
breaking: false
clientCacheBump: false
grep: isOneClickUnsubscribe, isLtiProtocolPost, csrfMiddleware, instrumentRequest, loggerMiddleware
---

# A module declares the requests the CSRF check admits

An app that edited `backend/src/middlewares/app.ts` to let requests of its own past the CSRF check, or past the
request span and the request log line, moves each into `crossSiteRequests` on its module's `defineBackendModule`, with
`untraced: true` where the span and the log line go too.

## What & why

`BackendModule.crossSiteRequests` takes `{ matches(ctx), untraced? }`. The CSRF middleware admits a request any
declaration matches, and the request span and the logger skip one an `untraced` declaration matches. The template's own
exemptions move out of `app.ts` onto their modules: the one-click unsubscribe onto `notification-module.ts`, the LTI
login and launch posts onto `auth-module.ts`.

## Blast radius

Not breaking: the same requests pass the CSRF check as before, and no template request is untraced. An app that never
edited `app.ts` sees nothing. No lens, database or `clientCacheVersion` change.

## Run

No script: manual.

## Manual steps

1. For each request the app let past the CSRF check in `app.ts`, declare `{ matches }` in `crossSiteRequests` of the module whose routes serve it, with the protocol that proves the caller in a comment beside it.
2. For a request the app also kept out of the request span and the log line, add `untraced: true` to its declaration.
3. Revert `backend/src/middlewares/app.ts` to the template's text, keeping any change it carries for another reason.

## Verify

Post a form with a session cookie and a foreign `Origin` to each declared route: it reaches the handler. Post it to
another route: it is a 403.

```sh
pnpm check
```
