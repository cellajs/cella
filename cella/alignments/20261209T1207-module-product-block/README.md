---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: productEntity, onMutation, onDemoCreated, DemoCreatedHook, membershipColumns, ModuleNotifications
---

# A module declares its product's Yjs and notification hooks in a product block

`defineBackendModule` drops `productEntity`, `yjsMaterializer`, `yjsEditable`, `notifications`, `onMutation`,
`onDemoCreated` and `membershipColumns`. A product module declares `product: { entityType, yjsMaterializer,
yjsEditable, notifications }`, as `defineFrontendModule` does, and `notifications: true` becomes `notifications: {}`.
After its `defineBackendModule`, a module calls `onMutation`, `registerDemoFiller` or `registerMembershipColumns`.
The hook types move beside the modules that read them.

## What & why

Each hook was a top-level field of `BackendModule` that its owning module read through a listener. A Yjs or
notification hook without `productEntity` was dropped at runtime: in the `product` block the type comes with its
hooks, and a second module that declares one product is refused at load. A mutation handler is keyed by event, and a
demo filler or membership columns by no product, so those three are functions of the module that runs them.

## Blast radius

Backend only, caught by the compiler: an object literal passed to `defineBackendModule` refuses the old fields, and an
import of a moved type fails. No database, lens or `clientCacheVersion` change. An app module that declared none of
these fields is unaffected.

## Run

No script: manual.

## Manual steps

1. `productEntity: '<type>'` becomes `product: { entityType: '<type>' }`, and the module's `yjsMaterializer`, `yjsEditable` and `notifications` move into it (raak `label-module.ts`, `task-module.ts`; projectcampus `item-module.ts`, `material-module.ts`, `comment-module.ts`, `deliverable-module.ts`, `label-module.ts`).
2. `notifications: true` becomes `notifications: {}` (projectcampus `item-module.ts`).
3. `onMutation: { '<event>': handler }` becomes one `onMutation('<event>', handler)` call per entry, from `#/lib/mutation-bus` (raak `label-module.ts`); an `entities-module.ts` that passes `publicCascadeHandlers()` drops it under `20261207T2103-share-links-replace-public`.
4. `onDemoCreated: fill` becomes `registerDemoFiller(fill)` from `#/modules/tenants/operations/create-demo` (raak `demo-module.ts`).
5. `membershipColumns: resolve` becomes `registerMembershipColumns(resolve)` from `#/modules/memberships/operations/insert-memberships` (raak `workspace-module.ts`; projectcampus `course-section-module.ts`).
6. Import `ModuleNotifications`, `NotificationSubjectRow` and `NotificationCandidate` from `#/modules/notification/notification-sources`, `DemoCreated` and `DemoFiller` (was `DemoCreatedHook`) from `create-demo`, and `MembershipColumnsResolver` and `MembershipModuleColumns` from `insert-memberships` (raak `fill-demo.ts`, `member-context.ts`; projectcampus `comment-notifications.ts`, `require-course-members.ts`).
7. A test of the app's own whose probe module declared `productEntity` with a Yjs or notification hook sets that hook on `getProductModule('<type>')` from `#/lib/module` instead: a second module that declares the product is refused. A probe that only declared `onMutation` calls `onMutation` without `defineBackendModule`.

## Verify

```sh
git grep -nE "productEntity|onDemoCreated|DemoCreatedHook|membershipColumns:|onMutation: \{|notifications: true" -- backend/src backend/tests
pnpm check
```
