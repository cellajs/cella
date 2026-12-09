---
breaking: true
clientCacheBump: false
caughtBy: compiler
---

# A demo fills from an organization.created handler

`registerDemoFiller`, `DemoFiller` and `DemoCreated` leave `backend/src/modules/tenants/operations/create-demo.ts`.
The demo build and the organization create dispatch `organization.created`, the organization delete
`organization.deleted`, and an app fills its demos from `onMutation('organization.created', handler)`, which returns
unless `ctx.var.tenant.kind` is `demo`. `onMutation` and `dispatchMutation` take channel and product events only.

## What & why

The organization's create and delete dispatched no event, so a handler for them compiled and never ran, and a demo
needed a hook of its own. An `organization.created` handler runs in the create's tenant transaction as the creator
inside the new organization, an `OrgContext` that `organizationMemberContext`
(`#/modules/organization/operations/member-context`) builds; its throw rolls the create back.

## Blast radius

Backend, caught by the compiler: an import of the removed names fails, and so does an `onMutation` for a `user` or
resource event, which never ran. raak: `demo-module.ts`, `fill-demo.ts`, `member-context.ts`, no change in behaviour.
projectcampus: nothing. No database, lens or `clientCacheVersion` change.

## Run

No script: manual.

## Manual steps

1. raak: in `backend/src/modules/demo/demo-module.ts`, `registerDemoFiller(fillDemo)` (`onDemoCreated: fillDemo` before `20261209T1207-module-product-block`) becomes `onMutation('organization.created', fillDemo)` from `#/lib/mutation-bus`.
2. raak: `fillDemo` in `operations/fill-demo.ts` becomes a `MutationHandler<'organization.created'>` that returns unless `ctx.var.tenant.kind === 'demo'`, and takes the account's id from `ctx.var.actor.id`, the organization and tenant from `ctx.var`, and passes `ctx` to `provisionSample`.
3. raak: delete `operations/member-context.ts`; a flow of its own that needs a member's context without a request calls `organizationMemberContext`.
4. An app's own `onMutation` or `dispatchMutation` for a `user` or resource event goes: nothing dispatched it.

## Verify

```sh
git grep -nE "registerDemoFiller|DemoFiller|DemoCreated|memberContext\(" -- backend   # no output
pnpm check
```

In raak, a new demo opens with its sample board, and a new organization outside a demo opens empty.
