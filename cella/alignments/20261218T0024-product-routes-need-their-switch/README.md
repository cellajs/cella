---
breaking: true
clientCacheBump: false
caughtBy: tests
grep: xEnabledBy
---
<!-- review:unreviewed -->

# A product route needs its switch

A backend module that declares `product` in `defineBackendModule` no longer boots when one of its routes lacks `xEnabledBy`. Add `xEnabledBy: { product: '<type>' }` to each route the boot error names.

## What & why

A product type is switched off in `appConfig.switchedOffProductTypes`. Its routes answer 404 then only when they declare `xEnabledBy`, and nothing checked that they did: a route without it stayed open. `defineBackendModule` now reads the routes of each app a product module mounts and throws on one without `xEnabledBy`. A route with another switch, such as `{ feature: '<name>' }`, passes.

## Blast radius

App product modules with a route that lacks `xEnabledBy`: the API and every test that boots it fail at load. A product module that mounts an app built with `new Hono()` fails too. No wire shape or database change.

## Run

No script: manual.

## Manual steps

1. Run `pnpm --filter backend test`: the boot error names the module, the route and its mount path.
2. Add `xEnabledBy: { product: '<type>' }` to that route in the module's `*-routes.ts`, with the product type the module declares, and run again until the API boots.
3. A route of a product module that carries another switch keeps it: a route has one switch.
4. A product module that mounts a `new Hono()` app builds it with `OpenAPIHono` and `createXRoute`.

## Verify

```sh
pnpm --filter backend test
pnpm check
```
