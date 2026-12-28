---
breaking: true
clientCacheBump: false
caughtBy: nothing
grep: modules.app, channel-tables.app, product-tables.app, product-mocks.app, retention-steps.app, bundle-config.app, attachment-seed-homes.app, notification-seed-subjects.app, lti-context-channel.app, lti-link-label.app, launch-context.app, background-fill.app, routes-config.app, alerts.app, gradients.app, text-blocks.app, transloadit-config, welcomeEmailTemplate
---
<!-- review:unreviewed -->

# App files that a generated list, a module or the hierarchy replaces

19 of the 34 `.app.` files go. An app moves its content into three files (`backend/src/db/tables.app.ts`, `backend/src/lti.app.ts`, `backend/scripts/seeds/seeds.app.ts`), onto its own product modules (`backgroundFill`) or into a slot (`app.alerts`), and deletes the old files and `shared/config/transloadit-config.ts`.

## What & why

Four app files listed what the folders already show: modules, channel and product tables, product mocks. `pnpm modules:write` now writes them as `.gen.ts`. Others held one value each and are grouped by subject, or repeat what the hierarchy, `dependencies` or a route file says and are derived. The welcome email, which nothing sent, is deleted with `text-blocks.app.json`. An entity then takes fewer registrations, and an app has fewer pinned files that go stale.

## Blast radius

Every app. No schema, API or cache change: the OpenAPI document lists its paths in another order. An app file the app never edited goes with the upgrade. One it did edit stays behind without a reader, and `pnpm unused` reports it.

## Run

No script: manual.

## Manual steps

1. Conflicts: the upgrade carries edited app files along to `tables.app.ts`, `lti.app.ts` and `gradients.css`. Take upstream's version of all three, and of `shared/src/upload-templates.ts`, where the app's old `transloadit-config.ts` ends up: `git checkout cella-upstream/main -- <path>`.
2. Lists: run `pnpm modules:write`, compare the four `backend/src/**/*.gen.ts` with `modules.app.ts`, `channel-tables.app.ts`, `product-tables.app.ts` and `product-mocks.app.ts`, then delete those. A table is found by `defineTable(` with `...channelColumns('<type>')` or `...productColumns('<type>')`, a mock by its name `mock<Type>` in a `*-mocks.ts`, a module by `<name>-module.ts` directly in its folder. An import of `#/modules.app` becomes `#/modules.gen`, and `appProductMocks` is `productMocksByType` from `#/mocks/product-mocks.gen`.
3. Tables: move `appRuntimePrivileges`, `appTenantTablesOutsideRls`, `appTablesWithoutOrganizationKey`, `appUnloggedTables` and `appSweepRules` from `product-tables.app.ts`, and `appRetentionSteps` from `retention-steps.app.ts`, to `backend/src/db/tables.app.ts`.
4. LTI: move the exports of `lti-context-channel.app.ts`, `lti-link-label.app.ts` and `launch-context.app.ts` to `backend/src/lti.app.ts`. Their types come from `#/lib/lti-context`, and a test mocks `#/lti.app`.
5. Seeds: move `tenantCount` and `membersPerOrganization` from `organization.app.ts`, `seedAppNotifications` from `notifications.app.ts` and `seedAppShowcase` from `showcase.app.ts` to `seeds.app.ts`. A long function keeps a file of its own with a plain name, which `seeds.app.ts` re-exports. The template seeds its own mentions only when `seedAppNotifications` returns no rows.
6. Seeded attachments: delete `attachment-seed-homes.app.ts` and `notification-seed-subjects.app.ts`. Attachments go in the nearest channel type one cannot do without, and mentions on every product with a notification source.
7. Child processes: rename each entry of `bundle-config.app.ts` to `<bundle name>.entry.ts` inside its module, and fix the path that starts it in development. A package the bundle must load from disk goes in the backend's `dependencies`.
8. Uploads: change `shared/transloadit-config` to `shared/upload-templates` in imports, delete `shared/config/transloadit-config.ts` if it is still there, and delete its line under `exports` in `shared/package.json`.
9. Channel pages: delete `routes-config.app.tsx`. `getChannelPath(type)` from `~/modules/entities/channel-route` gives `/@{$organizationSlug}/<type in kebab case>/$slug`, so a page with another path moves there. `ChannelEntityByType` moves to the channel's own module file.
10. Embedded channel pages: a launch opens `/embed` followed by the channel's path when that route exists, and the organization's embedded page otherwise. An app that sent the organization to another embedded page gives `embed/@{$organizationSlug}/organization.tsx` that page's content.
11. Background fill: for each product in `background-fill.app.ts`, declare `backgroundFill: ({ organizationId, channelType, channelId }) => …` beside `entityType` in its frontend module, returning the options for the channel types that listed it.
12. Alerts: render each alert of `alerts.app.tsx` as a tool in the slot `app.alerts` (signed-in pages) or `public.alerts` of an app module. The template's own are `prerelease` and `test-credentials`: hide one with `arrangements: { 'app.alerts': { hidden: ['prerelease'] } }`.
13. Gradients: move changed values of `gradients.app.css` to `tailwind.app.css` as variables: `--rich-gradient-image` on `.rich-gradient` and `.dark .rich-gradient`, `--dark-gradient-image` and `--dark-gradient-glow` on `.dark-gradient`. `none` turns one off. Delete the `gradients.app.css` import.
14. Welcome email: an app that sends `welcomeEmailTemplate`, or reads `text-blocks.app.json`, keeps its own copy under an app name.
15. Legal claims: `appSubprocessors` and `accessibilityReview` in `legal-config.app.ts` came with the template's own monitoring service and accessibility review. An app that has neither sets `[]` and `{ standard: 'WCAG 2.2 Level AA', reviewedAt: null, limitations: [], report: null }`.

## Verify

```sh
pnpm check
pnpm test:registry
git ls-files | grep -E "(modules|channel-tables|product-tables|product-mocks|retention-steps|bundle-config|attachment-seed-homes|notification-seed-subjects|lti-context-channel|lti-link-label|launch-context|background-fill|routes-config|alerts|gradients|text-blocks)\.app\.|transloadit-config|seeds/(organization|notifications|showcase)\.app\.ts"   # prints nothing
pnpm build   # backend/dist holds main.js, otel-log-transport.js and one file per *.entry.ts
```

Read by hand: open the organization page and a page of each other channel type, go offline, and reload: the lists of every product with a `backgroundFill` show their rows. The app's own alerts show on a signed-in page, and the sign-in page has the app's gradient in both themes.
