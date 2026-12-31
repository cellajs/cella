---
name: add-entity
description: Add a product or channel entity to an app built from cella. Settles kind, name, parent and roles with the user, declares the entity in the hierarchy, copies the reference module, fills every registration point (the typecheck and the config-driven tests identify most of them), keeps each edit where a template sync leaves it alone, and proves the result in the running app.
---
<!-- review:reviewed by:flipvanhaaren (2026-12-12, c8061cd2) -->

# Adding an entity

Use when an app needs a new kind of data: a **channel** (a place people join, with members and
roles) or a **product** (content inside a channel). The hierarchy entry does most of the work: from
it the template derives the id columns, RLS, the CDC publication, the permission rules, counters, live
updates and the offline queue. What you write is the module and a few registrations.

Copy the reference module file by file and keep its order of checks. The tables below say what changes in
each copy and how a missing part shows; the docs they link hold the reasons.
`backend/tests/entity-module-shape.test.ts` (the shape test) checks every entity module's file names, export
names and route order, and three registrations no type check finds.

## 1. Settle the design

Ask the user what the request leaves open. These are costly to change once rows exist.

| | Product | Channel |
| --- | --- | --- |
| Is | Content in a channel: syncs live, works offline, inherits access from its channel | A place with members and roles: plain CRUD, no offline queue |
| Name | Singular camelCase (`task`, `courseSection`): becomes the `<name>Id` column, the `<name>s` table and path, the module folder in kebab case, the locale keys | Same |
| Parent | Its home channel. `nullableAncestors` lets a row live higher up the chain | The organization or a channel below it |
| Roles | None of its own: the policy matrix grants per channel role | `roles` from the registry, most privileged first; optional `elevated` and `drafts` |
| Reference | `attachment` | `organization` (step 5 lists what a channel below it adds) |

Then ask which opt-ins it needs (step 6): a collaborative description, drafts, shares,
notifications, unseen badges, member stats, view counts, numbering, embedding in another product.

## 2. Keep it upgrade-safe

The app pulls template updates with `pnpm cella upgrade` (the `cella-upgrade` skill). Where an edit lives
decides whether an upgrade touches it: a file with `.app.` in its name is the app's to fill, and the app's
`cella/cella.config.ts` lists what else it owns (`ignored`) or overrides (`pinned`).

- **The new module folders** (`backend/src/modules/<name>/`, `frontend/src/modules/<name>/`): both
  module files declare `maintainer: 'app'`, and the CLI never merges an app module. Where attachment
  writes `'cella'` in a route tag or a schema's `x-tags`, write `'app'`.
- **App-owned, never merged**: `shared/config/` (hierarchy, config, permissions), `backend/drizzle/`.
- **App files**, pinned by their name, where the app's copy always wins: `backend/src/db/tables.app.ts`,
  `backend/src/schemas/schemas.app.ts`, `backend/src/lti.app.ts`, `backend/scripts/seeds/seeds.app.ts`,
  `shared/locales/*/common.app.json`, `shared/locales/*/error.app.json`.
- **Generated lists** (`*.gen.ts`, never edited): `pnpm modules:write` finds the entity's table, module and mock
  in its folder and lists them. `pnpm sdk`, `pnpm generate`, `pnpm dev` and `pnpm check` run it first.
- **Any other template file**: every change carries a `// fork: <why>` marker, or the next upgrade can
  merge it away. Look for a registration point first, and tell the user about each such edit.
- **UI that sibling entities share** (a card, a tile, a tab set): an app module of its own with
  `maintainer: 'app'`, never `common/`.

## 3. Declare it

| Place | Entry | A missing one shows as |
| --- | --- | --- |
| `shared/config/hierarchy-config.ts` | `.product('<name>', { parent: '<channel>' })` or `.channel('<name>', { parent, roles })`, after its parent. Roles come from the `roles` registry, most privileged first: nobody hands out a role above their own. Once a channel sits below the organization, the organization declares `participant` last, the role a first membership below gives, and writes no policy row for it | Type errors in every list below |
| `shared/config/permissions-config.ts` | A `case '<name>'` in hierarchy order, with grants only: `1`, or `'own'` for the creator. An omitted action is denied and `({})` marks a role that gets nothing. A channel also adds a row per role to `case 'user'` (who sees its people), to the case of every product below it, and its elevation and self lines ([Permissions](../../docs/PERMISSIONS.md#the-policy-consulted)) | Own case: type check (`unhandled`). `case 'user'` row: the shape test. A product row: nothing, the role reads no row |
| `shared/config/config.default.ts` | `defaultRestrictions.quotas.<name>`, the cap per tenant. A channel also goes in `menuStructure`; nested under another there, it lists under a parent its member holds, and takes a section of its own too when people join it without the parent. Then the opt-ins of step 6 | Type check (`tenant-restrictions.ts`, the menu) |
| `shared/locales/en/common.app.json` and each other language | `<name>`, `<name>_other` | Frontend type check |

Then `pnpm --filter backend ts`. The lists typed `satisfies Record<…EntityType, …>` fail on the new type
(`channel-tables.gen.ts` or `product-tables.gen.ts`, and `product-mocks.gen.ts`) until step 4 or 5 has written the
table and the mock and `pnpm modules:write` has run. The frontend type check means something only after `pnpm sdk`
has run on the new routes.

## 4. Product entity

Copy from `attachment`. Its file handling stays out unless the product stores files: storage keys,
presigned URLs, uploads, the offline blob store, the viewer and the renderers.
Reasons: [REST API](../../docs/INTEROPERABILITY.md#the-rest-api), [Sync engine](../../docs/SYNC_ENGINE.md),
[Tenant helpers](../../docs/MULTI_TENANCY.md#tenant-helpers), [Enforcement](../../docs/permissions/ENFORCEMENT.md).

### Backend: `backend/src/modules/<name>/`

Every file in the folder starts with `<name>-`, and a second table is `<name>-<things>-db.ts`.

| File | What to change in the copy | A missing one shows as |
| --- | --- | --- |
| `<name>-db.ts` | Columns: `...productColumns('<name>')`, the product's own, `...channelRelationColumns('<name>')`. Indexes in this order: `...productIndexes('<name>s', table)`, the product's own (one for the list's default order), `...channelRelationConstraints('<name>s', table, '<name>')`, `tenantPolicy('<name>s', table)`. A value list stands above the table, or in `shared` when the frontend reads it. A secret column goes in `backend/src/db/secret-columns.app.ts`. Stored files take attachment's `bucketName` and `keys`, the one shape the delete trigger queues | `product-tables.gen.ts` fails the type check; the schema verification and RLS suites |
| `<name>-schema.ts` | `<name>Schema`: the select schema with `auditShape`, `tombstoneShape` and `stx`, named `.openapi('<Name>', …)`; the shape of a jsonb column stands here. `<name>Bodies = productBodies('<name>', { createItem, fieldOps, blockFields })` gives `createManyBodySchema` (1 to `batchCreateMax` items) and the update bodies. `blockFields` lists the BlockNote columns; `fieldOps` holds no ancestor id. The list query is `productListQuerySchema({ …own params })` with `orderBy: orderByQuerySchema([...fields], '<field> <direction>')`. Names: `<name>CreateItemSchema`, `<name>BatchResponseSchema`, `<name>ParamSchema`, types `<Verb><Noun>Input` | `pnpm test:registry` (a type without its contract, a request array without `.max()`); boot rejects an ancestor id in `fieldOps` |
| `<name>-queries.ts` | Every database statement of the module, also one with a single caller: `find<Plural>Page(ctx, opts: ProductPageOpts<typeof <name>ListQuerySchema>)`, the inserts and updates, a row lock as `lock<X>`. A select whose rows are returned takes `servedColumns(table)`. The page query joins `listed`, `filters`, the search and the `where` of `seqRangeFetch(table, range)` with `and`, and takes the order of a range fetch from it. Its total is `productListTotal(ctx, '<name>', { unfiltered, rows })` through `resolveListTotal(query, source, { limit, offset, range })`; a list that always filters, or adds the caller's drafts, passes `cappedTotal(db, rows)` | A list without `listedProductsWhere` returns 500 in development and tests |
| `operations/` | One file per operation: the next table | |
| `<name>-routes.ts` | `createXRoutes(<name>RouteProps, { … })`, with `const <name>RouteProps: ModuleRouteProps = { tags: ['<name>s', 'app', 'product'], xEnabledBy: { product: '<name>' } }`: `appConfig.switchedOffProductTypes` then switches every route off. Collection paths first (`/`, `/~batch-create`, `/~batch-update`, `/~batch-delete`), then `/{<name>Id}` (get, `patch`) and its custom methods. Params from `organizationParamSchema.extend({ <name>Id: validIdSchema })`, `xGuard: [actorGuard, tenantGuard, orgGuard]`, attachment's limiters, and `...errors(…)` only for the statuses the handler throws. A route agents may call takes `xMcpTool`, a `summary` of its own and `.describe()` on every param and body field; any other route takes `xScope: '<name>:read'` or `'<name>:write'`. A `description` says what the caller may send and gets back | Boot: a route without the product's switch or without a scope. `mcp-tools.test.ts`. The shape test, for the order |
| `<name>-handlers.ts` | Handlers in route order, exported as `<name>Handlers`; each calls `<operationId>Op`, and the list responds through `readListPage` | The shape test |
| `<name>-mocks.ts` | `mock<Name>` (the insert mock the RLS, CDC and sequence suites seed through), `mock<Name>Response` under `withFakerSeed` and through `servedRow`, `mock<Plural>PageResponse`, `mockBatch<Plural>Response` and the request-body mocks of the route examples | `product-mocks.gen.ts` fails the type check; a response with an undeclared property returns 500 in development and tests |
| `<name>-module.ts` | `defineBackendModule({ name: '<name>s', maintainer: 'app', packages: ['frontend', 'backend'], description, product: { entityType: '<name>' }, routes: [{ path: '/organizations/:organizationId/<name>s', app: <name>Handlers }] })` | The shape test; no route is mounted |

| Operation | Copied from | What the copy keeps, and what to change |
| --- | --- | --- |
| Create | `batch-create-attachments.ts` | `<name>Bodies.normalizeCreateItems`, then `splitReplayedItems`, then for the fresh items one `tenantWrite`: `resolveRowHome` (the create check on the row as placed), `insertWithinTenantQuota`, `dispatchMutation(txCtx, '<name>.created', { after })`. `buildCreateResponse` returns the rows with `rejectedIds`, and 201 only when this request inserted a row. Rows of other tables a response embeds are read after the commit by one `respondWith<Name>s(ctx, rows)` of the module |
| Update | `update-attachment.ts`, `batch-update-attachments.ts` | The row writer (`write<Name>Update`, a `RowWriter`) holds the product's own rules: it starts from the row `getValidProduct(txCtx, id, '<name>', 'update', { forUpdate: true })` locked, merges with `<name>Bodies.resolveFieldOps`, and returns null when no field changes. The single update returns the locked row then, after `requirePreconditionsChecked`; the batch passes the writer to `updateProductsOp`. A batch route declares the statuses the writer throws; a 403 becomes a rejected id. A row that changes channel takes `/{<name>Id}/~move` and `moveProductOp` |
| List | `list-attachments.ts` | `listed = listedProductsWhere(ctx, table, { includeTombstones: !!range })`, with `range = seqRangeOf(input)`. A `channelId` narrows with `rowsBelowWhere`. The product's own filters stay out of a range fetch: a row that leaves one would never reach the caches. The operation adds no `deletedAt` condition. Rows go out through `withActorRefs` and `projectTombstones('<name>', …)`, declared as `productListResponseSchema('<name>', <name>Schema)` |
| Get | `get-attachment.ts` | `getValidProduct` returns served columns and opens its own read: no `servedRow` and no `tenantRead` around it alone |
| Delete | `batch-delete-attachments.ts` | One call of `deleteProductsOp`; an `onDelete` callback holds the product's own logic in the transaction |
| Any row a write returns | `to-product-response.ts` in `entities/` | `toProductResponse(ctx, table, row)` or `toProductResponses`: served columns and writers as references |

### Migrations and seed

- `pnpm generate`, read what it wrote under `backend/drizzle/` (the schema diff, and `side-effects.sql` with the
  triggers and the publication), then `pnpm --filter backend migrate`. CDC reads nothing until the publication
  matches its list of tables. Migrate before starting it.
- A type change of an array column with a default (`text[]` to `uuid[]`) needs a `DROP DEFAULT`
  before drizzle's `SET DATA TYPE … USING` and a `SET DEFAULT` after: Postgres does not cast the default.
- A seed, if the user wants rows to look at: one file per group of entities whose rows need each other's ids
  (`backend/scripts/seeds/NN-channels.seed.ts`, `NN-products.seed.ts`), from `20-attachment.seed.ts`.

### Frontend: `frontend/src/modules/<name>/`

Run `pnpm sdk` first: the module imports its types, client functions and Zod schemas from `sdk`. The folder's
root holds the declaration, the queries, types, search params and the single-entity files; other UI goes in a
folder named after its place on the page (`table/`, `sheet/`), functions in `helpers/`, hooks in `hooks/`, tests
in `tests/`. Reasons: [Client](../../docs/CLIENT.md), [query/README.md](../../../frontend/src/query/README.md).

| File | What to change in the copy | A missing one shows as |
| --- | --- | --- |
| `query-mutations.ts` | The variable types (`Create<Name>Vars`, `Update<Name>Vars`) and each mutation's request function, which an online write and its replay both send. A product with one mutation keeps it in `query.ts`, as bundle does | The replay test of the module |
| `query.ts`: keys and reads | `createProductKeys<Filters>('<name>')` and `registerEntityQueryKeys(keys, rangeFetch)`; `rangeFetch` spreads the whole `query` it receives into the list request and passes its `channelId` as the list's channel filter. The canonical options (one list per parent channel under `keys.list.home`, or one for the organization under `keys.list.all`, read whole through `readWholeList`), the list options (`tokenPaging`) and `<name>QueryOptions(organizationId, id)`, which spreads `primedDetail`. Both lists are wrapped in `syncedListOptions`; a paged list passes `{ staleTime: syncStaleTime }`. `registerEqualityFilterKeys('<name>', ['<column>'])` for a list filtered on a row column | Product keys without `rangeFetch` fail the type check; without the registration the first stream event for the type throws |
| `query.ts`: writes | Constants from the template's parts: `productCreateOptions({ keys, send, optimisticRow })`, `productUpdateOptions({ keys, single, many })`, `productDeleteOptions({ keys, send })`, and `productPublishOptions({ keys, send })` for a product with drafts. An option with a need of its own spreads the part and replaces one callback. Each hook returns `withVariablesFrom(mutation, toVariables)`; an update's variables come from `productUpdateVariables`. A description update always goes alone; `batchable` adds a condition of the product's own. A create whose form can close before the response sets `meta: { ...syncWriteOptions.meta, ...unsavedFormMeta(formId) }`. Outside React a mutation runs through `executeMutation(options, variables)`. Rows reach the cache through `writeRows`, never `setQueryData` | A write that is not queued is lost offline: the `two-tab-sync-test` skill |
| `query.ts`: the end of the file | `queryClient.setMutationDefaults(keys.create, …)` for every mutation and `setDetailQueryDefaults('<name>', fetchRow)` ([Paused writes](../../docs/CLIENT.md#paused-writes)); `registerDescriptionColumns` for columns derived from a description | A write queued before a reload never replays |
| `<name>-module.ts` | `defineFrontendModule({ name: '<name>s', maintainer: 'app', packages: ['frontend', 'backend'], description, product: { entityType: '<name>' } })`, with `import '~/modules/<name>/query'` at the top. `backgroundFill` beside `entityType`, as `attachment-module.tsx` has it, returns the canonical options for a place of the channel type that list is read per (`keys.list.home` or `keys.list.all`): the list then fills before a page asks for it | The shape test; mutation defaults load after the cache restores |
| `types.ts`, `search-params-schemas.ts` | Types only this module uses; the search schema of its list, and the search params that open one row | |
| A list | `table/<name>s-table.tsx`, `<name>s-bar.tsx`, `<name>s-columns.tsx` and `use-<name>-search-filters.tsx`; `<name>s-rows.ts` in the root holds `filter<Plural>` and `sort<Plural>` for a list filtered on the device. A filter option's count comes from `countOptions`, over the rows the other filters keep. A reorderable list moves its rows through `ReorderHandle` | |
| Single-entity files | `delete-<plural>.tsx`, `create-<name>-dialog.tsx` (exports its opener), `update-<name>-form.tsx` (reports `onSaved`; its opener closes the overlay), `<name>-description-editor.tsx` | |
| A route that shows it | Usually a tab of the parent channel's page: a thin file in that channel's route folder, like `frontend/src/routes/_app/@{$organizationSlug}/organization/attachments.tsx`, with `staticData.navTab` and a `head` through `tabHead`. A product shown inside another page needs no route: its `deepLinkParam` (step 6) opens it. A number derived from the rows (a count in a tab, a badge) takes a mount of its own: the page never waits for it | |
| Locale keys | In `shared/locales/en/common.app.json` and each other language: the texts its UI shows | Type check |

## 5. Channel entity

Copy from `organization`. The organization is the one channel per tenant: it has no parent, and its create
makes its tenant. The template has no channel below it: this section says where such a channel differs. A
channel table stays outside RLS: its handlers read through `ctx.var.db`, and no `seq`, `stx` or offline queue applies.

### Backend: `backend/src/modules/<name>/`

| File | What to change in the copy | A missing one shows as |
| --- | --- | --- |
| `<name>-db.ts` | `...channelColumns('<name>')`, then `organizationId: uuid().notNull()` and a non-null `uuid()` id column for each channel between it and the organization, with no `.references()`: the generated `path` column reads these. Constraints: `...channelConstraints('<name>s', table, '<name>')` | `channel-tables.gen.ts` fails the type check; migrating rejects a channel table without the slug's unique key |
| `<name>-schema.ts` | Plain body schemas. Create items: `z.object({ … }).array().min(1).max(…)`, with `noDuplicateSlugsRefine` when the item has a slug. Update: `z.object({ ...channelEditShape('<name>'), …own fields }).partial()`, without the id of a channel above it. List query: `channelListQuerySchema.extend({ ...nestedChannelListShape, … })`, which brings `includeArchived` and `onlyArchived`. `included` is `channelIncludedSchema('<name>')`; app counts on `included.counts` go in `appChannelCountFields` of `backend/src/schemas/schemas.app.ts` | Boot rejects an ancestor id in the update body |
| `<name>-queries.ts` | `find<Plural>Page(ctx, filters, page)`: `channelListQuery(ctx, '<name>', filters)` gives the row filter, the total and the sort columns, to which the module adds its own. A lookup by id narrows with `requestOrganizationWhere(ctx, table)` | A list without `readableChannelsWhere` returns 500 in development and tests |
| `<name>-routes.ts` | `createXRoutes(['<name>s', 'app', 'channel'], { … })` in this order: list `/`, `/~batch-create`, `/~batch-delete`, other collection methods, then `/{<name>Id}` get (also by `?slug=true`), `patch`, and its custom methods (`~publish`, `~join`, `~archive`). Create: `[userGuard, tenantGuard, orgGuard]`. Read and update: `[actorGuard, tenantGuard, orgGuard]` with `xScope: '<name>:read'` or `'<name>:write'`. A route behind `orgGuard` lists no `errors(404)`. The list across organizations takes `[userGuard]` and `xAnonymous: true` (a session from an LTI launch loads its menu through it) and `errors(403)` | Boot rejects the repeated 404 and a missing scope; the shape test, for the order |
| `<name>-handlers.ts` | Two apps: `<name>Handlers`, mounted at `/organizations/:organizationId/<name>s`, and `<name>ListHandlers` with the list across organizations, last in the file and mounted at `/organizations/-/<name>s` before the other mount | The shape test |
| `<name>-mocks.ts` | `mock<Name>`, `mock<Name>Response` with `included: mockChannelIncluded(key, row)`, `mock<Plural>PageResponse`, `mockBatch<Plural>Response` | The shape test |
| `<name>-module.ts` | `defineBackendModule` with both mounts in `routes`, the wildcard one first | The shape test |

| Operation | Copied from | What a channel below the organization does |
| --- | --- | --- |
| One row | `to-organization-response.ts` | Every operation that returns one channel calls `toChannelResponse(ctx, '<name>', row, binding, include)`; a module with counts of its own merges them in, in its own `to-<name>-response.ts` |
| List | `list-organizations.ts` | `resolveChannelListFilters(ctx, '<name>', input)` with the list's `organizationId` in `input`, then `find<Plural>Page`, then `toListedChannelResponses(ctx, '<name>', rows, include)` |
| Create | `batch-create-organizations.ts`, which runs none of these checks | In this order: read the parents with `resolveEntities` and reject one from another organization; `requireCanCreate(ctx, rowToCheckFrom('<name>', { organizationId, <parent>Id }))`; the app's own flags; then the slugs, with `keepItemsWithFreeSlug` or, where the server picks them, `generateUniqueSlugs`. A caller who may not create learns nothing of the slugs. Then one `tenantWrite`: `insertWithinTenantQuota`, the creator's membership through `insertMemberships` with `hierarchy.getMostPrivilegedRole('<name>')`, and `dispatchMutation` of `<name>.created` after both. Then `invalidateCache.user(user.id)` and `toCreatedChannelResponses`. A channel with `drafts` accepts `draft` and creates with `publishedAt: null` ([Drafts](../../docs/PERMISSIONS.md#drafts)) |
| Update | `update-organization.ts` | `getValidChannel(txCtx, id, '<name>', 'update', { forUpdate: true })` inside the `tenantWrite`; a new slug through `requireSlugFree(txCtx, row, slug)`; `writeChannelUpdate(txCtx, '<name>', row, values)` writes the fields that differ and dispatches `<name>.updated` |
| Publish | `publish-organization.ts` | `POST /{<name>Id}/~publish`, no body, `singlePointsLimiter`, 200 with the row; a published row comes back unchanged. It calls `writeChannelUpdate` with `{ publishedAt }` |
| Join | none | The module decides who may join and requires a membership above the channel, then calls `joinChannel(ctx, '<name>', row, role)`. The route lists `errors(403, 409)` |
| Delete | none: the organization's delete marks its tenant | `/~batch-delete`, whose handler calls `deleteChannelsOp(ctx, '<name>', ids)` |
| LTI context | `backend/src/lti.app.ts` | `ltiContextChannelType` returns the type and `createLtiContextChannel` creates it: through `insertWithinTenantQuota` with the `createdBy` it is handed, with no permission check and no membership, and a `<name>.created` dispatch with the member context of the launch. `ltiContextTypes` returns the LIS context types of the channel and null for every other type; the names are in `lti-vocabulary.ts` (`courseTypes`, `staffRoles`). [LTI](../../docs/LTI.md) |

A seed creates each channel with its creator's membership (`10-organization.seed.ts`).

### Frontend: `frontend/src/modules/<name>/`

| File | What to change in the copy | A missing one shows as |
| --- | --- | --- |
| `<name>-module.tsx` | `channel: { entityType: '<name>', menuSection, listQuery: (params) => <name>sListQueryOptions(params), fetchOne }`. The arrow reads the binding at call time; `fetchOne` fetches a channel no list holds. A channel shown under another in the menu (`menuStructure` `nestedType`) declares no `menuSection`. `productRoute` specifies another page for a product homed here. Augment the slot context: `declare module '~/lib/placements' { interface ChannelEntityByType { <name>: Enriched<Name> } }` | The shape test; a link to a channel outside every list finds nothing |
| `query.ts` | `createEntityKeys('<name>')`; `<name>QueryOptions(organizationId, id)`; the list options; `channelCreateOptions` and `channelUpdateOptions`. Neither toasts `slug_exists`: a form with a slug field passes `onError: showTakenSlug(form)` | |
| `route-logic.ts` | The layout's `beforeLoad` calls `resolveNestedChannel('<name>', args, { detailQueryOptions, fetchBySlug })` (args typed `ChannelLayoutArgs`) and puts only the id in the route context. The tabs' `beforeLoad` calls `guardChannelTabs(matches, <name>)` | |
| `use-route-<name>.ts` | The page's row, read from the query cache by the id in the route context | |
| `<name>-page.tsx` | The header it passes to `PageHeader` and `ChannelPageTabs`: `panel: <HeaderJoinedButton channel={…} />`, `more: <ChannelMoreMenu channel={…} />`, and a cover through `CoverEdit` with one `save` | |
| Forms and dialogs | `create-<name>-dialog.tsx` reports `onCreated`; `update-<name>-form.tsx` reports `onSaved`, and in settings takes `onSaved={useFollowSavedChannel(<name>)}` | |
| A table of channels | The parts in `~/modules/entities/channel-table/`: `channelNameColumn`, `channelCountColumns`, `channelActionsColumn` and `ChannelsTableBar`. A grid uses `EntityGridBar`. Both take `archivedFilter` for a list that takes `onlyArchived` | |
| Routes | Under `frontend/src/routes/_app/@{$organizationSlug}/<name>.$slug/`, built like the `organization/` folder, with the type in kebab case and the params `organizationSlug` and `slug`: `route.tsx` with `staticData.tabsSlot: '<name>.tabs'`, `members.tsx`, `settings.tsx` (`<ChannelSettingsPage entity={…} />` and a `settings-tools.tsx` from the `*ToolBase` helpers) and `$ltiTab.tsx` when the type holds LTI tabs. A channel an LTI context becomes also takes a route with the same path under `frontend/src/routes/embed/` | A missing page route is a type error in `channel-route.ts`. A layout route without `tabsSlot` throws when the page renders. `$ltiTab.tsx`: the shape test |
| `shared/config/config.default.ts` | `arrangements['<name>.tabs']` when the tabs need another order, a hidden template tab, or a tab in the More menu | |
| Locale keys | `tab_<name>s.text` when it is a tab of its parent, and the texts of its pages | Type check |

Also decide with the user:

- **An organization switch for the entity** (`coursesEnabled`): a key in `defaultOrganizationFlags`, which
  organization editors set and the create and the UI read.
- **The privacy page**: a kind of personal data the entity adds goes in `frontend/src/modules/legal/legal-config.app.ts`.
- **Products that move under it** (`attachment` from `organization` to `project`): change the product's `parent`
  in the hierarchy and `attachmentUploadTargets` in the config, and add the channel's roles to the product's
  policy case. Rows that exist need a data migration that gives them the new id column. The seed and the bench read
  the hierarchy ([bench seeds](../../../backend/bench/seeds/README.md#channels-above-attachments)).

## 6. Optional capabilities

- **Collaborative description**: a `description` in `blockFields` and `yjsMaterializer: update<Name>Op`
  in the backend module's `product`. A served column the update derives from it, such as a title, registers in
  `query.ts` through one `registerDescriptionColumns(type, { columns, derive })` call; the search
  column `keywords` reaches no client and registers nowhere. Model:
  [Yjs relay](../../../yjs/README.md). A description whose first block is the title takes its card, create
  field and derived columns from `frontend/src/modules/common/product-document/`.
- **Drafts** ([Sync engine](../../docs/SYNC_ENGINE.md#delivery-and-access)): spread `...publishedColumn`
  (`backend/src/db/utils/published-column.ts`) into the table and generate again. On a table that already
  holds rows, add `UPDATE <table> SET published_at = created_at` to the migration: without it every stored
  row becomes a draft. The product has `publish<Name>`: `POST /{<name>Id}/~publish`, no body,
  `singlePointsLimiter`, 200 with the row. It reads the row with
  `getValidProduct(txCtx, id, '<name>', 'update', { forUpdate: true })`, returns a published row as it is, and
  writes any other with
  `writeServerUpdate(txCtx, { entityType: '<name>', table, entity: row }, { publishedAt: getIsoDate() })`.
  A host that embeds files calls `publishLiveAttachments(txCtx, rows, now)` on create, on publish and when an
  update changes its files. The frontend sends it with `productPublishOptions`.
- **Shares**: `visitorView()` in the policy case, `...shareColumns()` in the table, `...mockShareColumns()` in the insert mock and
  `{ path: <the list's mount path>, app: shareHandlers('<name>', <name>Schema, <name>Tags) }` in the module's routes,
  which adds `~share` and `~unshare`. Give the list query `shared: sharedQuerySchema` and filter on it with `sharedQueryWhere`.
  Keep the three share columns out of the create and update bodies: the contract rejects them at boot.
  Write `<name>VisitorView`, a `VisitorView` whose schema holds what a visitor reads and no id but the row's own
  and its files', copied from `attachment-visitor-view.ts`, and mount
  `{ path: '/share/<plural>', app: visitorHandlers('<name>', <name>VisitorView, <name>Tags) }`,
  which adds the visitor's `~open-share` and unfurls the short link of a shared row. On the frontend, copy the attachment's
  `useSharedAttachment` into `query.ts`, and render the type's visitor view, which the module's `product` declares
  lazily as `visitorView`, inside `VisitorRead` (`attachment-visitor-view.tsx`). It signs the row's attachments with
  the attachment module's `useSharedAttachmentUrls`. The type's `~share` and `~unshare` mutations spread
  `shareMutationOptions`. Open the share from the row menu with `openShareDialog` over a `ShareLinkForm` bound to them
  (`share-attachment.tsx`), mark the row with `useSharingRowId`, show `ShareStatusIcon` after the name and offer
  `useShareFilter` in the list search.
- **Notifications**: `notifications: {}` in the backend module's `product` (or the readers of
  `ModuleNotifications` in `notification-sources.ts`), and `deepLinkParam` in the frontend
  `product` declaration: the search param that opens one row on the page that lists it, which also marks
  its notifications read. A view that shows the row in full without that param renders
  `<ThreadObserver threadId={row.id} />`, or its host's id for a row shown inside another.
- **Unseen badges, member stats**: list the type in `seenTrackedProductTypes`, or in
  `memberCountProductTypes` with a `memberStatIcon` on the frontend `product`. A switched-off type stands in neither.
- **Numbering**: `numberedProducts: { <name>: '<letter>' }` numbers the rows per home channel and gives
  each a short link, `/{code}/<letter>7`.
- **View counts**: `findProductViewCount` for one row, `productViewCountSelect()` with
  `productViewCountJoin(<table>.id)` for a list, `productViewCountSchema` for the response field
  (`backend/src/modules/entities/`). Never query `product_counters` yourself.
- **Embedding in another product**: an id array on the host, declared in `appConfig.productEmbeddings`
  ([Embeddings](../../docs/SYNC_ENGINE.md#embeddings)). The contract's `normalizeCreateItems` and `resolveFieldOps` drop the ids its writer does not read from the host column; ids the operation derives itself, from a description, go through `filterExistingProductIds`.
- **A page size**: `pageSizes.<name>s`, only when a list reads it as its default `limit`.
- **Tables that are no entity**: a table that holds an organization's rows takes an `organization_id`
  with `organizationForeignKey(table)` (its rows go with their organization, and the tenant policy compares that
  column) and the tenant policy (`tenantPolicy`) in its schema; `runtime_role` then reads and writes it under
  that policy with every privilege. An entry in `appRuntimePrivileges` of `backend/src/db/tables.app.ts` narrows
  them, as an append-only or read-only table needs. A table that holds no tenant's rows goes in that map too, with the
  privileges the code of `runtime_role` uses. A table with a key to the organizations table or to a tenant table
  always takes an `organization_id`: the release verify rejects one without it. Either kind may also take
  `appSweepRules` for rows the retention sweep deletes once they age out (each period from `appConfig.retention`), and `appUnloggedTables` for one a
  crash may empty.
  The release revokes the privileges of `runtime_role` on every table first: a table without an `organization_id` outside
  `appRuntimePrivileges` is closed to it, and a privilege beyond the map fails the release.
- **Rows that come with another entity** (default labels in each new project):
  `onMutation('<type>.created', handler)` in the module that owns the rows; the handler runs inside the
  create's transaction.
- **Config keys of the app's own**: `declare module` on the config types at the top of
  `shared/config/config.default.ts`, never an edit to those types.
- **Scheduled jobs and queues**: `jobs` and `queues` in `defineBackendModule`; the jobs service
  creates and runs them ([Jobs](../../docs/JOBS.md)).
- **A per-user client store** (recent picks): `localUserPersist('<base>', ...)` spread into its `persist`
  options, and the store imported by the `<name>-module` file.
- **Error types of its own**: `<type>` and `<type>.text` in `shared/locales/en/error.app.json`, thrown as
  `new AppError(status, '<type>', severity)`.
- **Accessibility audit and load tests**: the new pages and their states in `cella/a11y.app.ts`
  (the app's own), with a placeholder for the slug; bench rows as a seed file in
  `backend/bench/seeds/` with an `order` after the rows they reference.

## 7. Verify

1. `pnpm check` passes.
2. `pnpm test`. The suites that loop over every configured type (RLS isolation, schema verification,
   the product mock list, request bodies, secret columns, the read-sweep test, the shape test) now cover the
   entity. A failure there is a registration this skill lists, never a test to adjust. Add a test only for a rule of the
   entity's own, such as a policy with a row condition ([Testing](../../docs/TESTING.md)).
3. In the running app (`pnpm seed`, then the `verify` skill): open the page, create, rename and
   delete a row, and reload. For a product, the `two-tab-sync-test` skill: a create in one browser tab shows
   in the other, and a create made offline replays when the tab is back online.

## Report

Tell the user the kind, parent, roles and policy lines chosen, the opt-ins added and left out, each
template file edited with its `// fork:` marker, the outcome of each verify step, and what remains (UI,
other languages).
