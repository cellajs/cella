---
breaking: true
clientCacheBump: false
caughtBy: tests
---
<!-- review:unreviewed -->

# A test checks the shape of every entity module, and a product module passes its switch once

Bring each entity module of the app to the shape `backend/tests/entity-module-shape.test.ts` checks: file and export names, collection routes before item routes with the handlers in the same order, a declaration in every module folder, and three registrations. A product module passes its switch as the first argument of `createXRoutes`.

## What & why

The entity modules of the apps differ from the reference modules in file names, export names and route order, and nothing stopped the next difference. The shape test reads the hierarchy and reports each one, with three registrations no type check finds. Boot now rejects a product route without the product's own switch: a route with only a feature switch stayed open while its product was switched off.

## Blast radius

Every app: the test fails and names each file, export, route and registration. A product route with only a switch of its own fails at boot. The SDK changes in order alone. No path, database or `clientCacheVersion` change.

## Run

No script: manual.

## Manual steps

1. Every folder under `backend/src/modules/` and `frontend/src/modules/` holds `<folder>-module.ts` or `.tsx` (projectcampus: `likes`; tracy: `outside-heartbeat`, `project-tabs`, `release`).
2. An entity's backend folder holds `<name>-db.ts`, `-schema.ts`, `-queries.ts`, `-routes.ts`, `-handlers.ts`, `-mocks.ts`, `-module.ts` and `operations/`; its frontend folder holds `query.ts`.
3. Every file in that backend folder starts with `<name>-`: a second table is `<name>-<things>-db.ts`, and a file several modules share moves to `backend/src/modules/entities/` (projectcampus: 4 files in `course`, `course-section` and `item`; tracy: 5 files in `project` and `issue`).
4. Exports: `<name>Schema`, `export const <name>Routes` (no default export), `<name>Handlers`, the insert mock `mock<Name>` and `mock<Name>Response` (projectcampus: six routes files; edumaterials: `course-routes.ts`; tracy: `mockProject`).
5. In `<name>-routes.ts`, move every path without `{` above the first path with one, such as `/~batch-update`, `/~batch-delete` and `/~merge`.
6. Give `<name>-handlers.ts` the order of the routes file, then run `pnpm sdk`: the generated files change in order alone.
7. A product module declares `const <name>RouteProps: ModuleRouteProps = { tags, xEnabledBy: { product: '<name>' } }`, passes it as the first argument of `createXRoutes` and deletes each route's `xEnabledBy: { product }`.
8. A route's own feature or service switch stays on the route: both have to be on (raak: the three `capture` routes).
9. Delete a switched-off type from `seenTrackedProductTypes` and `memberCountProductTypes` (tracy: `attachment`).
10. `ltiContextTypes` in `backend/src/lti.app.ts` returns null for a channel type that is no LTI context, or the type's page takes a `$ltiTab.tsx` route (raak: `workspace`, `project`; tracy: `project`).
11. `case 'user'` in `permissions-config.ts` holds a row for every channel role, `({})` for a role that sees nobody.

## Verify

```sh
pnpm sdk
pnpm --filter backend exec cross-env TEST_SUITE=core vitest run tests/entity-module-shape.test.ts
pnpm check
```
