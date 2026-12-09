---
breaking: true
clientCacheBump: false
caughtBy: compiler
grep: productEntity, yjsMaterializer, yjsEditable, onMutation, onDemoCreated, DemoCreated, membershipColumns, notifications, ModuleNotifications
---

# A module registers its Yjs, notification, mutation, demo and membership hooks through functions

`defineBackendModule` drops `productEntity`, `yjsMaterializer`, `yjsEditable`, `onMutation`, `onDemoCreated`,
`membershipColumns` and `notifications`. After its `defineBackendModule`, a module calls the owning module's function:
`registerYjsMaterializer`, `registerYjsEditable`, `registerNotificationSource`, `onMutation`, `registerDemoFiller` or
`registerMembershipColumns`. The hooks' types move beside those functions.

## What & why

Each hook was a field of `BackendModule` that one owning module read through a listener. The core contract imported
types from ten feature modules, and a Yjs or notification hook without `productEntity` was dropped at runtime. Each
owning module now exports a register function that takes the product type: a hook without one cannot be written.
`notifications: true` becomes `registerNotificationSource(type)`; `DemoCreatedHook` is renamed `DemoFiller`.

## Blast radius

Backend only, caught by the compiler: an object literal passed to `defineBackendModule` refuses the old fields, and an
import of a moved type fails. No database, lens or `clientCacheVersion` change. An app module that declared none of
these fields is unaffected.

## Run

No script: manual.

## Manual steps

1. Delete each `productEntity: '<type>'`; the steps below pass that type (projectcampus `deliverable-module.ts` and `label-module.ts` only delete it).
2. `yjsMaterializer: op` becomes `registerYjsMaterializer('<type>', op)` from `#/modules/yjs/yjs-materializers` (raak `label-module.ts`, `task-module.ts`; projectcampus `item-module.ts`, `material-module.ts`).
3. `yjsEditable: check` becomes `registerYjsEditable('<type>', check)` from `#/modules/yjs/operations/authorize-yjs-editor` (projectcampus `item-module.ts`).
4. `notifications: true` becomes `registerNotificationSource('<type>')`, and `notifications: overrides` becomes `registerNotificationSource('<type>', overrides)`, from `#/modules/notification/notification-sources` (raak `task-module.ts`; projectcampus `item-module.ts`, `comment-module.ts`).
5. `onMutation: { '<event>': handler }` becomes one `onMutation('<event>', handler)` call per entry, from `#/lib/mutation-bus` (raak `label-module.ts`); an `entities-module.ts` that passes `publicCascadeHandlers()` drops it under `20261207T2103-share-links-replace-public`.
6. `onDemoCreated: fill` becomes `registerDemoFiller(fill)` from `#/modules/tenants/operations/create-demo` (raak `demo-module.ts`).
7. `membershipColumns: resolve` becomes `registerMembershipColumns(resolve)` from `#/modules/memberships/operations/insert-memberships` (raak `workspace-module.ts`).
8. Import `ModuleNotifications`, `NotificationSubjectRow` and `NotificationCandidate` from `notification-sources`, `DemoCreated` and `DemoFiller` (was `DemoCreatedHook`) from `create-demo`, and `MembershipColumnsResolver` and `MembershipModuleColumns` from `insert-memberships` (raak `fill-demo.ts`, `member-context.ts`; projectcampus `comment-notifications.ts`).
9. A test of the app's own that defines a probe module with these fields calls the register functions instead, without `defineBackendModule`.

## Verify

```sh
git grep -nE "productEntity|yjsMaterializer:|yjsEditable:|onDemoCreated|membershipColumns:|notifications: (true|\{)" -- backend/src backend/tests
pnpm check
```
