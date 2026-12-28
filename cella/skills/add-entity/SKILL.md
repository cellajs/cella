---
name: add-entity
description: Add a product or channel entity to an app built from cella. Settles kind, name, parent and roles with the user, declares the entity in the hierarchy, copies the reference module, fills every registration point (the typecheck and the config-driven tests identify most of them), keeps each edit where a template sync leaves it alone, and proves the result in the running app.
---
<!-- review:reviewed by:flipvanhaaren (2026-12-12, c8061cd2) -->

# Adding an entity

Use when an app needs a new kind of data: a **channel** (a place people join, with members and
roles) or a **product** (content inside a channel). The hierarchy entry does most of the work: from
it the template derives the id columns, RLS, the CDC publication, the permission rules, counters, live
updates and the offline queue. Your operations apply those rules through `getValidProduct`, `getValidChannel` and
the list queries, `listedProductsWhere` and `readableChannelsWhere`. What you write is the module and a few
registrations. Copy the reference module, keep its order of checks, and leave out what the new entity does not need.

## 1. Settle the design

Ask the user what the request leaves open. These are costly to change once rows exist.

| | Product | Channel |
| --- | --- | --- |
| Is | Content in a channel: syncs live, works offline, inherits access from its channel | A place with members and roles: plain CRUD, no offline queue |
| Name | Singular camelCase (`task`, `courseSection`): becomes the `<name>Id` column, the `<name>s` table and path, the locale keys | Same |
| Parent | Its home channel. `nullableAncestors` lets a row live higher up the chain | The organization or a channel below it |
| Roles | None of its own: the policy matrix grants per channel role | `roles` from the registry, most privileged first; optional `elevated` and `drafts` |
| Reference | `attachment` | `organization` (step 5 lists what a channel below it adds) |

Then ask which opt-ins it needs (step 6): a collaborative description, drafts, shares,
notifications, unseen badges, member stats, view counts, embedding in another product.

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

## 3. Declare it

1. `shared/config/hierarchy-config.ts`: `.product('<name>', { parent: '<channel>' })` or
   `.channel('<name>', { parent, roles })`, after its parent. Roles come from the
   `roles` registry at the top of the file, listed most privileged first: that order decides who may grant
   what, since nobody hands out a role above their own. Once a channel sits below the organization, the
   organization declares `participant` last, the role a first membership below gives, and writes no policy row for it.
2. `shared/config/permissions-config.ts`: a `case '<name>'` with one line per channel and role (`1`
   allow, `0` deny, `'own'` creator only). A type without a case fails the type check (`unhandled`).
   The model: [Permissions](../../docs/PERMISSIONS.md).
3. `shared/config/config.default.ts`: the opt-ins of step 6; a channel also goes in `menuStructure`.
   A channel nested under another there lists under a parent its member holds: give it a section of its
   own too when people join it without the parent.
4. `pnpm --filter backend ts`. The registries typed `satisfies Record<…EntityType, …>` fail on the
   new type: `channel-tables.gen.ts` or `product-tables.gen.ts`, and `product-mocks.gen.ts`. They close once step 4
   or 5 has written the table and the mock and `pnpm modules:write` has run, and the other backend errors with them. The
   frontend typecheck means something only after `pnpm sdk` has run on the new routes; it then asks
   for the channel's page route and `menuStructure` (a channel) and the `<name>` and `<name>_other` locale
   keys, which are typed.

## 4. Product entity

Copy from `attachment`, file by file. Its file handling is attachment's own and stays out unless
the product stores files: storage keys, presigned URLs, uploads, the offline blob store, the viewer
and the renderers.

### Backend: `backend/src/modules/<name>/`

- `<name>-db.ts` from `attachment-db.ts`, built with `defineTable` from `#/db/utils/define-table`, which gives
  every enum column a CHECK of its values (a changed list needs `pnpm generate`): `...productColumns('<name>')`,
  the product's own columns,
  `...channelRelationColumns('<name>')`. Its index list starts with `...productIndexes('<name>s', table)`
  and `...channelRelationConstraints('<name>s', table, '<name>')` (a key per ancestor column, composite
  with `organization_id` below the organization, and an index per ancestor below it), adds an index for the list's default
  order, and ends with `tenantPolicy('<name>s', table)`. A secret column (a hash, a token) goes in
  `backend/src/db/secret-columns.app.ts` (pinned). Stored files take an attachment's `bucketName` and `keys`,
  the one shape the delete trigger queues; a file held in any other column is deleted as an unused upload.
  `pnpm modules:write` finds the table by `defineTable(` and `...productColumns('<name>')` in the same export and lists it
  for `entityTables`: RLS privileges, the CDC publication, triggers and activity tracking follow from it.
- `<name>-schema.ts` from `attachment-schema.ts`: the response schema (the select schema with
  `auditShape`, `tombstoneShape` and `stx`, named with `.openapi('<Name>', …)`), then
  `<name>Contract = evolutionContract.product('<name>', { createItem, fieldOps, blockFields })`.
  `blockFields` lists the BlockNote columns, empty when there are none. A request array takes a
  `.max()`. `pnpm test:registry` fails an entity type without its contract.
- `operations/`, one file per operation:
  - **Create** (`batch-create-attachments.ts`): normalize the items with `await <name>Contract.normalizeCreateItems(ctx, items)`,
    which also rejects a block field with media of another organization.
    `splitReplayedItems(ctx, <name>sTable, items)` runs first, and only its `fresh` items go on:
    per item `resolveRowHome(txCtx, '<name>', item, values)`, which runs the create
    check on the row as placed (its `columns` join `values`), all inside the `tenantWrite` of
    the insert. The insert runs
    through `insertWithinTenantQuota(txCtx, '<name>', insert)`, which checks
    the tenant quota under a lock, and shares that transaction with `dispatchMutation(txCtx, '<name>.created', { after })`.
    `buildCreateResponse` returns the rows, `rejectedIds`, and `created`: the response status is 201 only when this
    request inserted a row.
  - **Update**: `getValidProduct(txCtx, id, '<name>', 'update', { forUpdate: true })` inside the write
    transaction: the merge starts from a locked row. `<name>Contract.resolveFieldOps` checks the block fields
    of the ops and merges them. The `/{<name>Id}` routes
    take an `ETag` and `If-Match` from `createXRoute` and that read checks it: the lock holds the row until the
    write commits. The update query takes no version condition, and a read for a write action without the
    lock is rejected once a request specifies an entity tag. When `resolveFieldOps` accepts no field, the operation calls
    `requirePreconditionsChecked` and returns the locked row as it is, with no update, no stamps and no
    `dispatchMutation`. Everything after the read is a row writer (`writeAttachmentUpdate`, a `RowWriter`),
    which returns null for that case and rejects a row it may not write with the 403 that `getValidChannel`
    throws. The batch update passes it to `updateProductsOp`, which locks and checks every row first, runs the
    writer per row in a savepoint, and returns rejected rows in `rejectedIds`. A batch that needs another
    policy composes `lockUpdatableRows`, `writeEachRow`, `batchUpdateResponse` and `dispatchUpdated` in its own
    operation. `fieldOps` never specifies an ancestor id column, which the contract rejects at boot: a type whose
    rows change channel takes a `/{<name>Id}/~move` route whose operation calls `moveProductOp`.
  - **List** (`list-attachments.ts`): the query schema is `productListQuerySchema({ …own params })`,
    with `orderBy: orderByQuerySchema([...fields], '<field> <direction>')` when the list orders. The
    operation takes the query and the `PageSlice` (`offset`, `limit`) that the handler's
    `readListPage` passes it, which also opens and issues the page tokens.
    `seqRangeOf(input)` tells a range fetch. The read runs in `tenantRead`, AND-s the `where` of
    `seqRangeFetch(<name>sTable, range)` and orders by its `orderBy`.
    `listedProductsWhere(ctx, <name>sTable, { includeTombstones: !!range })` gives the organization and
    read grants, and keeps deleted rows for a range fetch alone: RLS checks only the tenant. It is always a
    condition to AND in: `readListPage` returns 500 in development and tests without it. A
    `channelId` param narrows it with `rowsBelowWhere`. The product's own filters stay out of
    a range fetch: a row that leaves the filter would never reach the caches. The rows go out through
    `projectTombstones('<name>', …)` after `withActorRefs` to strip content from deleted rows, and
    the route declares the list page with `productListResponseSchema('<name>', <name>Schema)`. The total
    comes from `productListTotal(ctx, '<name>', { unfiltered, countQuery })`, which returns the organization's
    counter for an unfiltered list: `unfiltered` is false under a search, a param or a condition the list
    always adds. A list that always filters passes `exactTotal(countQuery)`.
  - **Delete** (`batch-delete-attachments.ts`): one call of `deleteProductsOp` with the product's table
    and the body's `stx`; an `onDelete` callback holds the product's own logic in the transaction, and
    what it returns comes back as `onDeleteResult`. A delete that narrows the ids in the transaction
    calls `splitDeleteByPermission` there, then `tombstoneProducts` with the ids it keeps.
  - **Single read** (`get-attachment.ts`).
- `<name>-queries.ts`, `<name>-handlers.ts`, and `<name>-mocks.ts`: an insert mock, a response mock
  under `withFakerSeed`, and the request-body mocks the route examples use. A select whose rows are returned
  directly takes `servedColumns(<name>sTable)`, and a row read or written whole for the server's own use
  is returned through `servedRow(<name>sTable, row)`, as attachment's create does. Both leave out the
  secret columns and `serverOnlyColumns`, and the response mock goes through `servedRow` too. In development and
  tests a response with a property its response schema does not declare returns 500, as a list without its readable-rows filter does.
- `<name>-routes.ts`: `createXRoutes(['<name>s', 'app', 'product'], { … })` with attachment's paths
  and methods (`/`, `/~batch-create`, `/~batch-update`, `/~batch-delete`, `/{<name>Id}` with a `patch`
  update), the path params from `organizationParamSchema.extend({ <name>Id: validIdSchema })`, every route with
  `xEnabledBy: { product: '<name>' }` (`appConfig.switchedOffProductTypes` then switches the product off),
  `xGuard: [actorGuard, tenantGuard, orgGuard]` and attachment's limiters, and `...errors(…)` in
  `responses` for the statuses its handler throws beyond its guards and limiters, as attachment's
  routes list them. A route agents may call takes `xMcpTool` (which implies its scope; supports optional
  `description` and `destructive` overrides); any other route takes `xScope: '<name>:read'` or
  `'<name>:write'`. For every route with `xMcpTool`, give a distinct `summary` (e.g. `List <plural>` vs
  `Get <singular>`), disambiguate single vs batch siblings in `description`, and add `.describe()` to
  every path param, query param, and body field (`mcp-tools.test.ts` enforces this on all mounted tools).
- `<name>-module.ts`: `defineBackendModule({ name: '<name>s', maintainer: 'app', packages: ['frontend', 'backend'],
  description, product: { entityType: '<name>' }, routes: [{ path: '/organizations/:organizationId/<name>s', app }] })`,
  directly in the module's folder, where `pnpm modules:write` looks for it.
- The insert mock is `mock<Name>` in `<name>-mocks.ts`, found by that name: the RLS, CDC and sequence suites seed
  every product through it.

### Migrations and seed

- `pnpm generate`, read what it wrote under `backend/drizzle/` (the schema diff, and `side-effects.sql` with the
  triggers and the publication), then `pnpm --filter backend migrate`. CDC reads
  nothing until the publication matches its registry. Migrate before starting it.
- A type change of an array column with a default (`text[]` to `uuid[]`) needs a `DROP DEFAULT`
  before drizzle's `SET DATA TYPE … USING` and a `SET DEFAULT` after: Postgres does not cast the default.
- A seed, if the user wants rows to look at: `backend/scripts/seeds/NN-<name>.seed.ts` from
  `20-attachment.seed.ts`. Product inserts set `stx: mockStx()`.

### Frontend: `frontend/src/modules/<name>/`

Run `pnpm sdk` first: the module imports its types, client functions and Zod schemas from `sdk`.

- `query.ts` from attachment's:
  - `createProductKeys<Filters>('<name>')` and `registerEntityQueryKeys(keys, rangeFetch)`, where
    `rangeFetch` spreads the whole `query` it receives (range and chunk limit) into the list
    request and passes the `channelId` it gets as the list's channel filter: a sync read specifies none and
    reads the organization; an export of one channel specifies it. Without the registration the first stream
    event for the type throws, and product keys without `rangeFetch` fail the type check. A
    channel entity takes `createEntityKeys`.
  - The canonical options (one list per parent channel, which sync keeps fresh, read whole through
    `fetchAllPages((page) => …)`), the list options (`tokenPaging(limit, (page, signal) => …)`, whose
    key holds the table's `orderBy` as the route's search holds it, and whose fetch sends it unchanged)
    and the detail options, which spread `primedDetail<Row>('<name>', id)`. Each fetch spreads `page` into its
    query and ends in `.then(existingRows)`, which types its rows.
    Both list options are wrapped in `syncedListOptions` (`~/query/lists/synced-list-options`): a list
    read keeps rows with a pending mutation as cached and runs on when the screen that started it
    leaves. Its second argument says how the list stays fresh. The canonical one passes none: its
    read merges the changes it overlapped, and it stays fresh for as long as sync does. The other
    list passes `{ staleTime: syncStaleTime }`, or a time of its own where its rows bring no change
    frame; the type check asks a paged list for it.
    Neither sets `staleTime` inside its own options.
  - Create, update and delete options are constants, and a callback that needs the query client reads
    `context.client`. Variables are typed `CreateVariables`, `UpdateVariables` and `DeleteVariables`
    (`~/query/writes/mutation-variables`), with the stx built when the edit is made and passed in the
    variables. Rows reach the cache through `writeRows` (`~/query/lists/write-rows`), never
    `setQueryData`: an invalidated query then stays invalidated. No `onMutate` cancels a list fetch.
  - Each hook returns `withVariablesFrom(mutation, toVariables)` (`~/query/writes/with-variables-from`):
    its `mutate` takes what the caller knows, and `toVariables` adds the organization and the stx, which
    the create builds with `createStxForCreate()`.
  - The create shows placeholders from `createOptimisticRow` through `writeRows`, settles with
    `writeCreatedRows` and rolls back with `removeCreatedRows` (`~/query/writes/product-create`). Its
    options specify `scope: syncWriteScope` (`~/query/writes/mutation-queue`), as the update's and the
    delete's do: every sync write of a browser tab goes in that one queue, and a `mutationFn` never
    waits for another sync write. They set `meta: { suppressGlobalErrorToast: true }` and toast
    through `createEntityError('<name>')`.
  - A create whose form can close before the response, as an offline one, adds `unsavedFormMeta(formId)`
    (`~/modules/common/form/rejected-values`) to that `meta`, and its `onError` returns rejected values to
    the form `unsavedFormIdOf(meta)` identifies through `restoreRejectedValues`.
  - The update's options come from `productUpdateOptions` and its variables from `productUpdateVariables`
    (`~/query/writes/product-update`). The options take the single request and, where the product has a
    batch route, the batch request: updates queued behind one go as one batch, a row's queued edits as
    one update, and `batchable` sends ops with a block field alone. A column the server derives when
    another one is written goes in `derivedKeys` (a description's columns come from
    `registerDescriptionColumns`). An update with needs of its own composes the same steps: `patchRow`
    and `writeReturnedRow`, and its `mutationFn` sends through `sendQueuedUpdates`
    (`~/query/writes/send-queued-updates`), which also tells the user when a newer edit replaced theirs.
  - The delete's options come from `productDeleteOptions` and its variables from `productDeleteVariables`
    (`~/query/writes/product-delete`). A delete with needs of its own composes `removeDeletedRows`.
  - A rejected update or delete keeps no copy to put back: its `onSettled` calls
    `invalidateEmbeddingHosts` and `invalidateIfLastMutation`, which fetch the rows again.
  - These steps keep the copies in step that host rows embed (`appConfig.productEmbeddings`): a module
    calls no propagation of its own.
  - At the end of the file, `queryClient.setMutationDefaults(keys.create, …)` for all three and
    `setDetailQueryDefaults('<name>', fetchRow)` for the detail
    ([Paused writes](../../docs/CLIENT.md#paused-writes)), as attachment's `query.ts` sets them.
  - Lists filtered on a row column: `registerEqualityFilterKeys('<name>', ['<column>'])`. A new
    row then refetches only the lists it can belong to.
- `query-mutations.ts` from attachment's, for a product the client creates, updates and deletes: the variable types and
  each mutation's `mutationFn`, the request an online write and its replay both send. `query.ts` imports them for its hooks
  and its mutation defaults, and a test reads a replay's request from this file without the defaults `query.ts` sets
  when it loads. A product with one mutation, as bundle's delete, keeps it in `query.ts`.
- `<name>-module.ts`: `defineFrontendModule({ name: '<name>s', maintainer: 'app', packages: ['frontend', 'backend'],
  description, product: { entityType: '<name>' } })`, with `import '~/modules/<name>/query'` at the top
  to register the mutation defaults before the cache restores.
- `types.ts`, `search-params-schemas.ts` and the UI. A reorderable list moves its rows through
  `ReorderHandle`.
- `backgroundFill` beside `entityType` in `<name>-module.ts`, as `attachment-module.tsx` has it: the canonical options
  for a place whose `channelType` is a parent of the product. Its lists then fill before a page asks for them.
- A route that shows it, usually a tab of the parent channel's page: a thin file in that channel's
  route folder, like `frontend/src/routes/_app/@{$organizationSlug}/organization/attachments.tsx`,
  with its `staticData.navTab` and a `head` through `tabHead`, which reads the tab's label from it.
  A product shown inside another page (a panel, a sheet) needs no
  route: its `deepLinkParam` (step 6) opens it.
- Locale keys in `shared/locales/en/common.app.json` and each other language the app ships: `<name>`,
  `<name>_other` and the texts its UI shows.

## 5. Channel entity

Copy from `organization`. The organization is the spine: it has no parent, one per tenant, and its
create makes its tenant. A channel below it differs where this section says. A channel
table stays outside RLS: its handlers use `ctx.var.db`, and no `seq`, `stx` or offline queue applies.

### Backend

- `<name>-db.ts`, built with `defineTable` as well: `...channelColumns('<name>')`, then
  `organizationId: uuid().notNull()` and a non-null `uuid()` id column for each channel between it and the organization, with no `.references()`.
  The generated `path` column reads these. Its constraints are `...channelConstraints('<name>s', table, '<name>')`,
  as `organization-db.ts` has them: `UNIQUE (organization_id, id)` (the target of the composite
  `(organization_id, <name>_id)` keys of the tables below it and the membership tables), the slug's unique key inside
  the organization (which migrating rejects a channel table without), and per ancestor column an index and a key
  (composite below the organization), cascading with it.
- `pnpm modules:write` finds the table by `...channelColumns('<name>')` and lists it.
- `<name>-schema.ts`: plain body schemas, as `organization-schema.ts` has them: the create items
  (`z.object({ … }).array().min(1).max(…)` with `noDuplicateSlugsRefine`) and the update body
  (`z.object({ … }).partial()`), which `createXRoute` rejects at boot when it includes the id column of a
  channel above it. The list query is `channelListQuerySchema.extend({ ...nestedChannelListShape, … })`. App counts
  on its `included.counts` go in `appChannelCountFields` in `backend/src/schemas/schemas.app.ts`; the
  operation that reads the channel fills them. Its `toolsConfig` is `channelToolsConfigSchema('<name>')`
  and its `included` is `channelIncludedSchema('<name>')`.
- Routes (`organization-routes.ts`): create at `/~batch-create` with `[userGuard, tenantGuard, orgGuard]`;
  read and update (`patch`) at `/{<name>Id}` with
  `[actorGuard, tenantGuard, orgGuard]` and `xScope: '<name>:read'` or `'<name>:write'`, all mounted at
  `/organizations/:organizationId/<name>s`; the user's list across organizations at `/`
  with `[userGuard]`, mounted at the wildcard parent `/organizations/-/<name>s`, listed before the per-organization
  mount. A route behind `orgGuard` lists no `errors(404)`: the guard returns it, and `createXRoute` rejects the repeat at boot.
- **One row** (`to-organization-response.ts`): every operation that returns one channel calls
  `toChannelResponse(ctx, '<name>', row, binding, include)`, which fills its writers, the counts the caller
  may read, the caller's membership and `inheritedToolsConfig`; a module with counts of its own merges them in.
- **List** (`list-organizations.ts`, `findListedOrganizations`): `resolveChannelListFilters(ctx, '<name>', input)`
  decides which rows the list narrows to (the caller's memberships, another user's with `memberUserId` in the
  organizations where the caller sees them, every readable row of one organization with `scope=organization`) and
  rejects the filters that do not fit, among them `scope=organization` without `organizationId`: pass the list's
  `organizationId` in `input`; `channelListQuery(ctx, '<name>', filters)` gives the row filter, the exact total and the sort
  columns, to which the module adds its own; `findChannelListIncluded(ctx, '<name>', rows, include)` gives each
  row's `included`.
- **Create** (`batch-create-organizations.ts`, which needs none of the checks a channel below it runs), in this order:
  read the parents in one query with `resolveEntities` and reject one from another organization;
  `requireCanCreate(ctx, rowToCheckFrom('<name>', { organizationId, <parent>Id }))` before any slug is read: a caller who may not
  create learns nothing of the slugs; `keepItemsWithFreeSlug(ctx, '<name>', items)`, which rejects a taken slug as
  `slug_exists` (where the server picks the slug, `generateUniqueSlugs(ctx, names, { entityType: '<name>', organizationId })`).
  Then one `tenantWrite` inserts the rows through `insertWithinTenantQuota(txCtx, '<name>', insert)`, which
  counts the tenant quota under a lock, inserts the creator's membership with `insertMemberships`
  (role `hierarchy.getMostPrivilegedRole('<name>')`), and dispatches `<name>.created` after both: a handler that
  writes product rows needs the tenant transaction, whose tenant policy hides every row and rejects every
  write outside one. Then `invalidateCache.user(user.id)`, and the response comes from
  `toCreatedChannelResponses(ctx, '<name>', rows, memberships)`: each row with its writer, the creator's
  membership and the counts of a new channel. A channel that
  declares `drafts` accepts `draft` and creates with `publishedAt: null`, as the organization does
  ([Drafts](../../docs/PERMISSIONS.md#drafts)).
- **Update** (`update-organization.ts`): `getValidChannel(txCtx, id, '<name>', 'update', { forUpdate: true })`
  inside the operation's `tenantWrite`. The `If-Match` check and the `before` of `<name>.updated` read that
  row, and the lock holds it until the write commits: a read for a write action without it is rejected once a
  request specifies an entity tag. A new slug goes through `requireSlugFree(txCtx, row, slug)`. Then
  `writeChannelUpdate(txCtx, '<name>', row, values)` writes the fields that differ and dispatches
  `<name>.updated`; when none differs it returns the locked row with `written: false`. A publish
  (`publish-organization.ts`) calls it with `{ publishedAt }` after its `publishedAt !== null` return. A query
  of the module's own that looks up by id narrows to the request with
  `requestOrganizationWhere(ctx, <name>sTable)`.
- **Delete**: the handler calls `deleteChannelsOp(ctx, '<name>', ids)`, which splits the ids by permission
  and then, in one `tenantWrite`, deletes inside the request's organization and dispatches `<name>.deleted`. The
  organization's own delete marks its tenant and is no example.
- Every write of a channel row dispatches in its transaction: `writeChannelUpdate` sends `<name>.updated` for an
  update and a publish, `archiveChannelOp` for an archive, and `deleteChannelsOp` sends `<name>.deleted`.
- Mocks (`organization-mocks.ts`): the response mock takes its membership from `mockMembershipOf(key, row)`,
  which reads the channel type and ancestor ids off the mocked row.
- The policy case needs elevation and self lines ([Permissions](../../docs/PERMISSIONS.md#the-policy-consulted)).
- A channel an LTI context becomes ([LTI](../../docs/LTI.md)): `ltiContextChannelType` returns it and
  `createLtiContextChannel` creates it, both in `backend/src/lti.app.ts`. The
  first launch of any role creates the channel: the create inserts through `insertWithinTenantQuota` with the
  `createdBy` it is handed, checks no permission, gives nobody a membership, and dispatches `<name>.created` with
  the member context the launch hands it. `ltiContextTypes` in the same file says which LIS context types it is.
- A seed, if the user wants channels to look at: `backend/scripts/seeds/NN-<name>.seed.ts` from
  `10-organization.seed.ts`, each channel with its creator's membership.

### Frontend

- `<name>-module.tsx` from `organization-module.tsx`: `channel: { entityType: '<name>', menuSection,
  listQuery: (params) => <name>sListQueryOptions(params) }`. The arrow reads the binding at call time.
  A channel shown under another one in the menu (`menuStructure` `nestedType`) declares no
  `menuSection`. A product homed in the channel opens on the channel's own page; `productRoute`
  specifies another page, for an app that shows the channel inside another channel's page. Augment the
  slot context with
  `declare module '~/lib/placements' { interface ChannelEntityByType { <name>: Enriched<Name> } }`.
- The page's path is `/@{$organizationSlug}/<name>/$slug`, with the type in kebab case (`courseSection` as
  `course-section`): `getChannelPath` derives it, and a missing route is a type error in `channel-route.ts`.
  The params keep these names: every link to the channel fills `organizationSlug` and `slug`. A channel an
  LTI context becomes also takes a route with the same path under `frontend/src/routes/embed/`, built like
  `organization.tsx` in that folder; without one its launch opens the organization's embedded page.
- `shared/config/config.default.ts`: an entry in `menuStructure`, and `arrangements['<name>.tabs']` when
  its tabs need an `order` other than their declared one, a template tab is `hidden`, or a tab such as
  `settings` moves to the More menu (`more`; a route that validates search also needs `localSearchInSheet`).
  The channel's page component sets the `JoinedButton` as `panel` and
  `more: <ChannelMoreMenu channel={…} parentRouteId="…" />` in the header it passes to `PageHeader` and
  `ChannelPageTabs`, as `organization-page.tsx` does: `navigation.joinedState` decides which of them shows the role.
- Routes under `frontend/src/routes/_app/@{$organizationSlug}/<name>.$slug/`, built like the
  `organization/` folder: `route.tsx` with `tabsSlot: '<name>.tabs'` and a `beforeLoad` that resolves
  the channel from the slug (`resolveChannelBySlug`), puts only its id in the route context (a `head`
  reads the name with `cachedChannelName('<name>', id)`, a component the row from the query cache) and calls
  `guardChannelTabs(matches, '<layout route id>', <name>)`, which guards on the slot and the actions the
  tab bar reads; `members.tsx`, `settings.tsx` (`<ChannelSettingsPage entity={…} />`, with a
  `settings-tools.tsx` built from the `*ToolBase` helpers, whose forms take
  `onSaved={useFollowSavedChannel(<name>)}`) and `$tool.tsx` for slot tabs. Logic goes
  in the module's `route-logic.ts`. A channel has several route components: each takes a file of its
  own under `route-components/`, which imports its page statically.
- The `backgroundFill` of each product below it: a query for a place whose `channelType` is `<name>`. The fill adds
  the channel's members itself.
- Locale keys in `shared/locales/en/common.app.json`: `<name>`, `<name>_other`, `tab_<name>s.text` when it is a
  tab of its parent, and the texts of its pages.

### Moving a product under it

Products often move into the new channel (`attachment` from `organization` to `project`). Change the
product's `parent` in the hierarchy, then `attachmentUploadTargets` in the config and the `channelType` its
`backgroundFill` compares. The seed and the bench read the hierarchy and find that channel themselves
([bench seeds](../../../backend/bench/seeds/README.md#channels-above-attachments)).
Rows that already exist need a data migration that gives them the new id column.

## 6. Optional capabilities

- **Collaborative description**: a `description` in `blockFields` and `yjsMaterializer: update<Name>Op`
  in the backend module's `product`. A served column the update derives from it, such as a title, registers in
  `query.ts` through one `registerDescriptionColumns(type, { columns, derive })` call; the search
  column `keywords` reaches no client and registers nowhere. Model:
  [Yjs relay](../../../yjs/README.md).
- **Drafts** ([Sync engine](../../docs/SYNC_ENGINE.md#delivery-and-access)): spread `...publishedColumn`
  (`backend/src/db/utils/published-column.ts`) into the table and generate again. On a table that already
  holds rows, add `UPDATE <table> SET published_at = created_at` to the migration: without it every stored
  row becomes a draft. Publishing is a route of its own: read the row with
  `getValidProduct(txCtx, id, '<name>', 'update', { forUpdate: true })`, return a published row as it is, and
  write any other with
  `writeServerUpdate(txCtx, { entityType: '<name>', table, entity: row }, { publishedAt: getIsoDate() }, undefined)`
  (`entities/operations/update-products.ts`), which stores the server's `stx` and dispatches `<name>.updated`
  with the fields it accepted.
- **Range response cache** ([Sync engine](../../docs/SYNC_ENGINE.md#range-response-cache)): on the list route
  `xCache: [rangeResponseCache('<name>')]`, as attachment does. Only for a list whose range response
  depends on the permission cache key and URL alone: a field that differs per user rules it out.
  A per-user filter does not: a range fetch with any filter parameter bypasses the cache.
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
  the attachment module's `useSharedAttachmentUrls`, which sends the share's type to the one
  `presignAttachmentShareUrls` of every type. The type's `~share` and `~unshare` mutations spread
  `shareMutationOptions`. Open the share from the row menu with `openShareDialog` over a `ShareLinkForm` bound to them
  (`share-attachment.tsx`), mark the row with `useSharingRowId`, show `ShareStatusIcon` after the name and offer
  `useShareFilter` in the list search.
- **Notifications**: `notifications: {}` in the backend module's `product` (or the readers of
  `ModuleNotifications` in `notification-sources.ts`), and `deepLinkParam` in the frontend
  `product` declaration: the search param that opens one row on the page that lists it.
- **Unseen badges, member stats**: list the type in `seenTrackedProductTypes`, or in
  `memberCountProductTypes` with a `memberStatIcon` on the frontend `product`.
- **View counts**: `findProductViewCount` for one row, `productViewCountSelect()` with
  `productViewCountJoin(<table>.id)` for a list, `productViewCountSchema` for the response field
  (`backend/src/modules/entities/`). Never query `product_counters` yourself.
- **Embedding in another product**: an id array on the host, declared in `appConfig.productEmbeddings`
  ([Embeddings](../../docs/SYNC_ENGINE.md#embeddings)). The contract's `normalizeCreateItems` and `resolveFieldOps` drop the ids its writer does not read from the host column; ids the operation derives itself, from a description, go through `filterExistingProductIds`.
- **Limits**: `defaultRestrictions.quotas` for a per-tenant cap, `pageSizes` for the default page size of its list.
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
   the product mock registry, request bodies, secret columns, the read-sweep test) now cover the entity. A failure there
   is a registration this skill lists, never a test to adjust. Add a test only for a rule of the
   entity's own, such as a policy with a row condition ([Testing](../../docs/TESTING.md)).
3. In the running app (`pnpm seed`, then the `verify` skill): open the page, create, rename and
   delete a row, and reload. For a product, the `two-tab-sync-test` skill: a create in one browser tab shows
   in the other, and a create made offline replays when the tab is back online.

## Report

Tell the user the kind, parent, roles and policy lines chosen, the opt-ins added and left out, each
template file edited with its `// fork:` marker, the outcome of each verify step, and what remains (UI,
other languages).
