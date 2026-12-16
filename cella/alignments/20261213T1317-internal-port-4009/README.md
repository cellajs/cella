---
breaking: true
clientCacheBump: false
caughtBy: tests
grep: internalPort
---
<!-- review:reviewed by:flipvanhaaren (2026-12-16, 5f8fd5ab) -->

# The API's internal listener moves to port 4009

`cella/infra/description.yml` states `internalPort: 4009` for the `backend` service. An app sets the same value in
`services.backend` of its own `shared/config/config.default.ts`, then applies each environment before its next release
deploys.

## What & why

App number 4 shifted the internal listener from 4005 to 4045, a port `fetch` refuses. With the listener on 4009 and
nothing on 4005, `devAppIndex` takes every number from 0 to 9. Ports 4007 and 4008 stay free for services of the app's
own.

## Blast radius

Every app. The apply moves the load balancer's private frontend from port 14005 to 14009. With `singleVM: true` that
interrupts nothing. With `singleVM: false` live updates pause from the apply until the next deploy ends. No database or
`clientCacheVersion` change.

## Run

No script: manual.

## Manual steps

1. In `shared/config/config.default.ts`, set `internalPort: 4009` on `services.backend`. Until then the test `builds for index 4` fails, and every `pnpm cella infra` action that reads an environment refuses with `states 4009 where appConfig.services.backend.internalPort gives 4005`.
2. An app service on 4005 or 4009 moves to a free port such as 4007 or 4008, in `shared/config/config.default.ts` and `cella/infra/description.app.yml`. On 4005 it fails the same test, on 4009 the engine refuses it as `also the port of`.
3. Merge the upgrade, then run `pnpm cella infra apply --mode <mode>` from that commit for each environment. An environment that follows the releases needs it before the release PR merges: its `release-applied` check fails until then. Any other ends **apply needed**, and the apply starts its deploy again.
4. With `singleVM: false`, apply only when the release can merge right after. CDC and the Yjs relay dial 14005 until the deploy replaces their machines. Meanwhile no change reaches another client live and no collaborative description is saved to its row. Both catch up afterwards: the replication slot and the relay's log keep what is missed.

## Verify

```sh
pnpm cella infra description --mode production   # prints the app, no refusal
pnpm check
pnpm exec vitest run --project=shared shared/src/config-builder/app-config.test.ts
```

After the deploy, an entity renamed in one browser shows its new name in a second one without a reload.
