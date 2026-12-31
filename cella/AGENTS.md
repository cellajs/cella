<!-- review:reviewed by:flipvanhaaren (2026-12-11, 3c9c1e64) -->
# Cella agent guidelines (AGENTS.md)

## Project summary

Cella is a TypeScript template for collaborative web apps with an offline and realtime sync engine on PostgreSQL, OpenAPI, and TanStack Query ([Architecture](./docs/ARCHITECTURE.md)).

[config.default.ts](../shared/config/config.default.ts) merges into `appConfig` and [hierarchy-config.ts](../shared/config/hierarchy-config.ts) builds `hierarchy`, both from `shared` ([shared/README.md](../shared/README.md); secrets in `.env`). Apps customize config, hierarchy, and permissions. Always write entity-agnostic code and never hardcode default entities or roles.

## Before you finish

**Run `pnpm check` at the repo root after any code change; report done only once it passes clean** (or report failures explicitly).

- **Drizzle tables changed:** `pnpm generate`
- **A service or `shared` changed:** `pnpm test:registry`
- **`cella/infra/` changed:** `pnpm --filter ./cella test` (deploy engine lives in [cella-cli](https://github.com/cellajs/cella-cli/tree/main/src/infra))
- **Before a PR:** `pnpm lint:types` (CI runs it; `pnpm check` does not)

## Documentation map

| Area | Reference |
| --- | --- |
| Architecture & data lifecycle | [ARCHITECTURE.md](./docs/ARCHITECTURE.md) |
| Auth, sessions, anonymous accounts | [AUTHENTICATION.md](./docs/AUTHENTICATION.md), [SESSIONS.md](./docs/authentication/SESSIONS.md) |
| Permissions, guards, enforcement | [PERMISSIONS.md](./docs/PERMISSIONS.md), [ENFORCEMENT.md](./docs/permissions/ENFORCEMENT.md) |
| Multi-tenancy & RLS | [MULTI_TENANCY.md](./docs/MULTI_TENANCY.md) |
| REST, OAuth, MCP, LTI, shares | [INTEROPERABILITY.md](./docs/INTEROPERABILITY.md) |
| Sync engine, CDC, Yjs | [SYNC_ENGINE.md](./docs/SYNC_ENGINE.md), [cdc/README.md](../cdc/README.md), [yjs/README.md](../yjs/README.md) |
| Client cache, offline, per-user DB | [CLIENT.md](./docs/CLIENT.md), [query/README.md](../frontend/src/query/README.md), [lib/README.md](../frontend/src/lib/README.md) |
| Jobs & retention | [JOBS.md](./docs/JOBS.md), [DATA_RETENTION.md](./docs/DATA_RETENTION.md) |
| Locales & i18n | [shared/locales/README.md](../shared/locales/README.md) |
| Testing policy & suites | [TESTING.md](./docs/TESTING.md) |
| Failed deploys (boot diagnostics first) | [Debug a failed deploy](./docs/deployment/RUNBOOKS.md#debug-a-failed-deploy) |
| Adding an entity | [add-entity](./skills/add-entity/SKILL.md) |
| Dev stacks, worktrees, browser checks | [verify](./skills/verify/SKILL.md) |

## Routing

### Backend (Hono + OpenAPI)

- **Routes & handlers:** Declare routes with `createXRoutes` in `<module>-routes.ts` (never `createRoute`; see `XRouteProps`). Set `operationId` only when the SDK name differs from the route name. Implement handlers with `.openapi()` in `<module>-handlers.ts`. An entity module lists collection paths before item paths, and its handlers keep the route order. Each handler calls `<operationId>Op` from `operations/<operation-id>.ts`; operations that share private helpers share one file named after the first operation or their resource.
- **REST shape:** Follow aep.dev ([REST API](./docs/INTEROPERABILITY.md#the-rest-api)): kebab-case collections with `{<singular>Id}`, `patch` updates, `/~verb` custom methods (clients send `:verb`), `~batch-create`/`update`/`delete`, `204` hard deletes, and `list<Plural>` / `get|create|update|delete<Singular>` (or verb-first) operationIds. Protocol routes (auth, OAuth, MCP, Yjs, LTI) keep spec shapes.
- **Lists:** Extend `listQuerySchema` (`pageQuerySchema` without search, `productListQuerySchema` for products), order via `orderByQuerySchema`, and respond through `readListPage`. Filter product lists/search with `listedProductsWhere` (`includeTombstones` for range fetches, `ownDraftsWhere` for caller drafts) and channel lists with `readableChannelsWhere` (`readListPage` returns 500 in dev/tests if skipped). Frontend paging uses `tokenPaging`, whole lists use `readWholeList`, and an export wraps its page fetch in `fetchWithinRateLimit`.
- **Errors & responses:** `chainErrors` (`x-routes.ts`) documents guard/limiter/switch/request errors (`get` without `xRateLimiter` inherits `readLimiter`'s 429). Spread `errors(...)` into `responses` only for handler-thrown statuses; never declare 5xx or DB 409 `write_conflict`. Use `json()` for custom error bodies. Add a header `description` only when clients must act on it. Keep response `description` to a short label (details follow a blank line). A route `description` says what the caller may send and gets back, never how sync stores it. A batch update declares the statuses its row writer throws; a 403 becomes a rejected id.

### Frontend (TanStack Router)

- **Route files:** Never edit `routeTree.gen.ts`. Keep route files as thin shims (path, `staticData`, glue, static page import); put `beforeLoad`/loader logic, components, and search schemas in module files (`route-logic.ts`, `route-components.tsx` or `route-components/`, `search-params-schemas.ts`) via `getRouteApi`. Options stand in the order `staticData`, `params`, `validateSearch`, `search`, `beforeLoad`, `loaderDeps`, `loader`, `head`, error and pending components, `component`. `_app` is the sign-in gate (`requireSession` elsewhere); use default error, not-found, and pending components (a channel layout takes `ChannelErrorComponent`).
- **Static pages:** A routed page or page tab is a static import: the router splits each route's component into a chunk and loads it before the route commits. Use `lazyNamed` only for a view a person may never open (a sheet, a dialog, an editor behind a click), behind a fallback that has that view's frame; a `loader` calls its `preload` where the route is likely to show it.
- **Route first:** Show the page before loading its content. `beforeLoad` resolves only navigation targets (session, slug to ID, guard, redirect) and returns ids: route context holds `<entity>Id`, the page reads the row from the cache with `useRoute<Entity>()`, and `head` titles from the cache (`cachedChannelName`). Skip a side effect (toast, store write, mark as seen) when `preload` is true. Wrap repeat-visit renders slower than 200 ms (such as boards) in `SkeletonFirst`.
- **Loaders:** A `loader` starts the reads of the page it opens and never awaits skeleton-backed content: each page tab starts its own reads, a layout only what every tab shows. It awaits only a read that decides the layout and has no box of its own (the home page's parts), with a `.catch`.
- **Loading:** A page draws its bar, headings, column heads and row frames at once, and only values wait as `Skeleton` bars (`pendingRows` in a `DataTable`); a layout route component shows no page spinner. Nothing appears above content that is already shown: an element that depends on data has its place from the first frame, or goes below the content or into the bar. Columns known only from a response are the ones of the last visit until it arrives (`useLastShape`). A list shows a failed first load, the loading frame, the empty state or its rows, in that order, and its bar stands from the first frame.
- **Read states:** A failed read shows `ErrorPlaceholder` where its content stands (pass `onRetry`), with `inPlaceErrorMeta` on the query; an uncached read offline shows the same, never an endless spinner or an empty state. A read of the same view under a new filter, period or search keeps the last response on screen, dimmed (`DimWhileRead`; a `DataTable` dims itself). A part that can fail alone (a settings card, a board panel) has its own `ReadBoundary` inside its `Suspense`. Only a list that was fetched can say that something is missing: a failed fetch never shows as none.

## Middleware & guards

The API is same-origin (no CORS). Cross-site form posts bypass CSRF only via the module's `crossSiteRequests` alongside their protocol proof. Guard chains: [Enforcement](./docs/permissions/ENFORCEMENT.md#guards).

- **Context types:** Type operations on the narrowest context needed (`DbContext`, `ActorContext` with no `user` row, `OrgContext`, `UserContext`, or intersections). Request/response helpers take `RequestContext` intersected with needed vars; only functions setting vars take `Context<Env>`.
- **Guards & `xMiddleware`:** `ctx.var` reflects `xGuard`; add the missing guard if a var is absent, never re-check in the handler. Mount `actorGuard` only on `ActorContext` routes (API keys and service account tokens set no `ctx.var.user`). Wrap guards, caches, and limiters in `xMiddleware` declaring `errors`, `requires`, and (for guards) `security` and `provides`.
- **Archived channels:** `requireUnarchived` blocks writes using `orgGuard`'s archived IDs. Pass `ignoreArchive` to `getValidChannel` only for archive/unarchive, member removal, and invitation withdrawal/lists, and to `getValidProduct` only for ending a share ([Archived channels](./docs/PERMISSIONS.md#archived-channels)). `linkAttachmentKeys` checks `read` and stays open so in-flight uploads finish.
- **Tenancy:** Product handlers use `backend/src/db/tenant-transaction.ts` (`tenantRead`, `tenantWrite`, `visitorTenantRead`); channel handlers read via `ctx.var.db` and write via `tenantWrite` or `writeTransaction` ([Tenant helpers](./docs/MULTI_TENANCY.md#tenant-helpers)).
- **ETag & locks:** `/{<entity>Id}` routes get `ETag` and `If-Match` from `createXRoute` ([REST API](./docs/INTEROPERABILITY.md#the-rest-api)). Read via `getValidProduct`/`getValidChannel`, passing `{ forUpdate: true }` inside write transactions. No-op updates write nothing and return the saved row after `requirePreconditionsChecked`.
- **Secret & server-only columns:** Register secrets only in `backend/src/db/secret-columns.ts` (`secret-columns.app.ts` for apps) and server-only product columns (such as `keywords`) in `serverOnlyColumns` beside it. Use `servedColumns(table)` on response queries and `servedRow(table, row)` when returning full rows.

## Error handling

- **Backend:** Throw `AppError` with an i18n `type` from `shared/locales/en/error` (`error.app.json` for apps); Postgres errors map automatically. Responses are RFC 9457 Problem Details (`title`: `<type>`, `detail`: message or `<type>.text`, `meta`: top-level fields on `error.<member>`).
- **Frontend:** `frontend/src/query/on-error.ts` toasts every `ApiError` except `service_unavailable` (down alert) and `/me` 401. Toast locally only with `meta.suppressGlobalErrorToast` (as product mutations do via `createEntityError`) to prevent duplicate toasts.

## Auth and permissions

- Build `Access` via `accessFrom(ctx)` (`sessionAccess` outside a request) and frontend UI checks via `useCan` (UI shaping only; the backend decides). Never assemble `Access` manually. Pass a `rowToCheck` (never call it a subject).
- Write the policy matrix (`permissions-config.ts`) in hierarchy order with grants only: an omitted action is denied, and `({})` marks a role that deliberately gets nothing.
- Issue, redeem, and consume tokens only through `auth/core/tokens/` (enforced by Biome).
- Specify the proof (`session`, `API key`, `access token`). Reserve `credential` exclusively for WebAuthn passkeys ([Permissions](./docs/PERMISSIONS.md), [Interoperability](./docs/INTEROPERABILITY.md)).

## State, types & API

### Client & server state

- **Query modules:** Keep TanStack Query options, keys, and mutations in module `query.ts`; a synced product's request functions and variable types stand in `query-mutations.ts`, which its replay test reads ([Client](./docs/CLIENT.md), [query/README.md](../frontend/src/query/README.md)). Use `frontend/src/query/lists/` and `writes/` helpers, and call `setMutationDefaults` at top level of `query.ts` imported by `<name>-module` ([add-entity](./skills/add-entity/SKILL.md)). Read queued mutations via `mutation-variables.ts` (never cast) and call `registerVariablesUpgrade` on shape changes. Reserve product `list` and `detail` keys for synced rows; other reads need a distinct second key segment.
- **Zustand stores:** Place module stores in `*-store.ts`, read via single-value selectors (`useShallow` only for derived arrays/objects), call actions on the store alias (`uiStore.getState().setMode()`), and bail before `set` on no-op updates. Look up per-row values by key, keep single-file stores private, and use React context only for compound UI or third-party providers.
- **Persistence:** Never mirror entities into Zustand or call `localStorage` from hooks/components; UI preferences use Zustand `persist`. New per-user stores spread `localUserPersist('<base>', ...)` into their `persist` options, load from their `<name>-module`, and scope tenant/org/entity inside state ([per-user database](./docs/CLIENT.md#the-per-user-database)).
- **SDK & memberships:** Never edit `sdk/gen/`; run `pnpm sdk` after backend route/schema changes and import shared types from `sdk` (module-only types go in `types.ts`). Use `included.membership` only to prime `meKeys.memberships`; never flatten it onto entities or read it in UI/feature logic.
- **Database tables:** Put Drizzle tables in module `*-db.ts`. An entity module keeps every database statement in its `*-queries.ts`, also with one caller: a page query is `find<Plural>Page`, a row lock `lock<X>`. `pnpm modules:write` lists the entity tables, module declarations and product mocks it finds in `backend/src/modules` as `*.gen.ts` (never edit them). Entity IDs are UUID v7; use nanoid only for short IDs (such as device IDs) or IDs longer than a UUID.
- **Update forms:** Submit via `handleChanges` from `useFormWithUnsaved` (changed fields only); keep `defaultValues` to rendered fields and reset from the response after save. The form reports `onSaved` and closes no overlay: its opener does.

### Validation, types & casts

- **Schemas & boundaries:** Keep Zod v4 schemas in `<module>-schema.ts` (shared in `backend/src/schemas/`). Receiver schemas own cross-process payloads: receivers parse via `schema.safeParse(parseJson(text))` (`shared/utils/parse-json`); senders check via `satisfies z.input<typeof schema>`. `JSON.parse` and fetch bodies are `unknown` (`shared/src/boundary.d.ts`); backend, CDC, and Yjs typecheck without DOM. Narrow loose data (jsonb, cache, URLs) at read time with `isRecord`, `typeof`, or guards; parse descriptions via `parseBlocks`.
- **Request bounds:** Apply `.max()` to request strings and arrays before refinements. Use `boundedRecord` or `z.partialRecord` over enums for records, and `csvQuerySchema` for query lists.
- **Types:** Infer from Zod (`z.infer<typeof schema>` locally; `<Verb><Noun>Input` in `*-schema.ts` when shared). Export shared types by name (never `Parameters<typeof f>` or `ReturnType<typeof f>`) and annotate exported functions with long inferred return types.
- **Casts:** Avoid `as`; prefer annotations (`const x: T = value`), `Object.assign`, `satisfies`, `as const`, or `value satisfies T as T`. **Never use `as unknown as` or `as never`** without explicit permission; try `isNull()`, generics, or a dedicated type, and comment unavoidable library/mock gaps. Type guards must check every claimed property. Use `isRecord`/`asRecord` (`shared/utils/as-record`) and `objectKeys`/`objectEntries` (`shared/utils/object-keys`).
- **Unions:** Map members with `satisfies Record<Union, X>`. End `switch` statements with `default: return unhandled(x)` (`shared/utils/unhandled`), or `x satisfies never` before rejecting stored data.

### Absent values

- Make fields optional/nullable only when a real template or app writer omits them (tests do not count). Resolve defaults once on entry and type the result required; model coupled fields as a discriminated union.
- Never add `?.`, `??`, fallbacks, or early returns for values typed present; fix the declaration if absence is real. Never use `!` outside tests (enforced by Biome); narrow on entry or throw.
- Single-row queries return `rows.at(0)` and let callers handle misses.
- Keep runtime checks beyond TypeScript only for untrusted/external data (parsed JSON, jsonb, stored cache, stream frames, URLs), missing platform APIs, or checks guarding permissions, quotas, or sync steps. Throw with a named case; never skip or fall back permissively.

## OpenAPI & mocks

- Register `.openapi('Name')` in `*-schema.ts` only for shapes returned by multiple operations, embedded in other schemas, stream frames, or core concepts (`Me`, `UploadToken`). Keep single-operation responses, enums, and request bodies inline; share identical shapes; keep variants unnamed and override `description`/`example` when needed.
- Named components need `description`, deterministic `mockXResponse()`, and `x-tags: schemaTags(kind, module, maintainer)` (`kind`: `data`/`embedded`/`stream`/`errors`; `maintainer`: `'cella'`/`'app'`).
- Nullable named schemas use `z.union([schema, z.null()])`, never `schema.nullable()`.
- Ship both an insert mock (tests/seeds) and deterministic response mock (OpenAPI) per entity; pass `mockUniqueEnforcer()` for unique values.

## Sync engine

Model: [Sync engine](./docs/SYNC_ENGINE.md).

- **Sync writes:** Create `stx` at edit time for updates (`createStxForUpdate`) and pass it in mutation variables; creates and deletes send none. Create handlers detect replays via `findReplayedRows()`. Product modules build their bodies with `productBodies`; channel modules export plain body schemas. Every sync write spreads `syncWriteOptions`.
- **Update dispatch & Yjs:** Updates dispatch `<type>.updated` with `before` (read `forUpdate`) index-aligned with `after`; Yjs records a changed description as an outside write ([Yjs](../yjs/README.md#outside-writes)). No-op updates write/dispatch nothing and return the stored row. Server edits to user-editable fields use `writeServerUpdate`; server-only edits leave `stx` unchanged. Register description-derived columns in `query.ts` ([add-entity](./skills/add-entity/SKILL.md#6-optional-capabilities)); build inline descriptions on `useInPlaceDescription`.
- **Signals & provenance:** Declare non-product signals in `defineBackendModule`/`defineFrontendModule` (`signals`), emit after commit via `sendSignal`, and mark durable when offline clients must not miss them ([Changes and signals](./docs/SYNC_ENGINE.md#changes-and-signals)). Wrap non-tenant captured-table writes in `writeTransaction` (provenance); record an activity no row change makes (a sign-in, a denial) via `recordAct` declared in `acts` ([CDC](../cdc/README.md#who-wrote-a-change)). Extend sync-derived per-user state only via `sync-events.ts` (never import modules into the prioritizer).
- **Wire evolution:** Bump `appConfig.clientCacheVersion` in the same PR as breaking wire changes ([The persister](./docs/CLIENT.md#the-persister)).

### Cross-product references

- Product relationships are data only; permissions always flow through channels. Use `appConfig.productEmbeddings` host ID arrays ([Embeddings](./docs/SYNC_ENGINE.md#embeddings)) or the mutation bus (`onMutation`/`dispatchMutation`) for lifecycle side effects. Derive usage counts client-side from synced hosts and filter derived IDs with `filterExistingProductIds`. Child-side host FKs (`<host>Id`) are deprecated ([conversion guide](https://github.com/cellajs/cella/blob/0.23.0/cella/migrations/20260730T1009-owned-host-embedding/README.md)).
- **Draft attachments:** Hosts with drafts persist pre-publish uploads with `draft` (`persistAttachments`) and publish via `publishLiveAttachments` ([Drafts](./docs/PERMISSIONS.md#drafts)).

## Coding patterns

### Where a file lives

Single-module code stays in that module (an app module counts as a user).

| Location | Owns | Boundary |
| --- | --- | --- |
| `frontend/src/modules/<name>/` | Feature module (`<name>-module.ts`/`.tsx` via `defineFrontendModule`). Its root holds the declaration, queries, types, search params and single-entity files; other UI goes in a folder named after its place on the page (`table/`, `sheet/`), functions in `helpers/`, hooks in `hooks/` | App shared components belong in an app module (`maintainer: 'app'`), never `common/`; a hook or helper one folder alone uses stays in that folder |
| `backend/src/modules/entities/` | Code used by 2+ channel or product modules | A module's own operations and queries stay in the module; app files keep plain names |
| `frontend/src/modules/ui/` | Wrapped Base UI primitives and their hooks | Wrapped exports only; imports no module |
| `frontend/src/modules/common/` | App-aware code shared by 2+ template modules | Subfolder for multi-file subjects; root for single components |
| `frontend/src/modules/shell/` | Shell mounted by `main.tsx` and layout routes | Imported only by routes and `main.tsx` |
| `frontend/src/hooks/`, `utils/` | Generic code shared by 2+ areas (no app concepts) | Imports no module; `utils/` is stateless (caches ok) and imports only `shared`, packages, `utils/`. App files keep plain names |
| `frontend/src/lib/` | Page-wide infrastructure below `query/` and modules | See [lib/README.md](../frontend/src/lib/README.md) |
| `frontend/src/service-worker/` | Service worker (`sw.ts` standalone bundle, never imported) and bridge | Imports neither `query/` nor modules |
| `shared/src/` | Code read by 2+ packages | Single-package files stay in their package; generic helpers in `utils/`, multi-file subjects in folders, single contracts at root |

### Architecture & extension patterns

- **Placements & listeners:** Cross-module page content is a tool in a slot (`appConfig.arrangements`, channel `toolsConfig`), and a page tab is a child route with `staticData.navTab`; `visibleTo` is UI-only and entity links target the layout route without a tab. Register page-lifetime listeners once outside React (`init*()` in `main.tsx` or router events in `routes/router.ts`); React effects subscribe only for component lifetime with cleanup.
- **App files (`.app.`):** Template extension stubs use `.app.` beside their reader (`secret-columns.app.ts`), one file per subject (`tables.app.ts`, `lti.app.ts`, `seeds.app.ts`); the CLI pins them by name. Prefer a declaration on the app's own module (a slot tool, `backgroundFill`) or a value derived from the hierarchy over a new stub. Add extension points as `.app.` files, never `cella/cella.config.ts` `pinned` (reserved for app overrides of template files). App-only files in template folders keep plain names. An app declares config keys of its own by `declare module` on the config types at the top of `shared/config/config.default.ts`, never by an edit to those types.
- **Backend hooks:** Customize template operations only via `onMutation` or a `product` capability in `defineBackendModule` that template modules also declare; otherwise use config-driven template rules or a `// fork:` edit in the app, never new module fields or register functions.
- **Entity hierarchy & IDs:** Derive ID column names from the hierarchy (`EntityIdColumns<TS, V>`, `EntityIdColumnKey<T>`, `entityIdColumnKey(type)`); never hand-write `` `${type}Id` `` or `'projectId'`. Write `'organization'` and `organizationId` directly (`organization()`). Keep row-location logic and kind guards as bound `EntityHierarchy` methods (injectable param typed `EntityHierarchy`, defaulting to singleton; entity-type input typed `string`, narrowed in `resolveHierarchy`); their SQL twins (`channelPathSql`, `homeIdSql`) are backend functions in `backend/src/db/utils/` taking the same param. Read entity types and kind guards from `hierarchy` alone, so a `vi.mock('shared')` that replaces it returns `{ ...actual, hierarchy }`. A Drizzle `enum:` takes `nonEmpty(hierarchy.channelTypes)`.
- **Row stamps:** User/service tables spread `auditColumns()` (products also `tombstoneColumns()`); writers reference `actors` (except invitations/tokens). Move `updatedAt`/`updatedBy` via `updateStamps`/`deleteStamps` on every write to a user-editable field or lifecycle state (publish, archive, soft delete), never on server-only bookkeeping (last seen, counters): `updatedAt` is the ETag's row version. Use `getIsoDate()` and `isoTimestamp()` (never Drizzle `timestamp()`). Reversible states are booleans/statuses (never client timestamps); one-way acts are `<verb>At` + `<verb>By`. Serialize writers via `withActorRefs` (`ActorRef`); full schemas spread `auditShape`, base schemas omit writers.
- **Retention:** Configure periods in `appConfig.retention` ([Data lifecycle](./docs/ARCHITECTURE.md#data-lifecycle)). Add DB cleanup to `run-retention.ts` (`sweepRules`, `expiryRules`, `lifecycleSteps`, `appRetentionSteps`); `tenants-removal` runs hourly for deleted/demo tenants. Reserve other pg-boss jobs for external I/O or keys unavailable to the DB. Product file tables store `bucket_name` and `keys` for automated cleanup.
- **Promises & env vars:** Prefix unawaited promises with `void` and catch internally; end unawaited `.then` chains with rejection handlers (`pnpm lint:types` enforces). Keep one validated `env` module per process (Biome enforces `noProcessEnv`); config decides per environment, env per machine. Flags accept only `true`; absent values use `.optional()`.

### UI, motion & i18n

- **UI & icons:** Use Base UI (`@base-ui/react`, never Radix) wrapped in `frontend/src/modules/ui/` (raw imports from `@base-ui/react/<part>`). Icons use `lucide-react` `*Icon` names sized with `size-*` classes (never `size` prop; Biome enforces). Type icon props as `IconComponent`; custom SVGs carry `lucide`. Close `X` icons are `size-4` (attachment viewer toolbar: `size-5`).
- **Styling:** Three semantic text color steps with no resting opacity dimming; `border-input` for interactive edges, `border` for frames, `bg-hover` for hover fills (filled controls thin their fill, e.g. `hover:bg-secondary/80`). Share class strings via components, variants, or `@utility` (never exported `tw` constants).
- **Table cells:** One click over the whole cell does what the cell is for: its link or button takes `size="cell"` (`cell-cover` beside a second control), its editor opens at once, and a name that is a link is renamed from the row menu (`byCommand`). A tooltip shows only what the cell leaves out (`data-tooltip-content`; cut text needs none), and a reason behind a value is an `ExplainedValue`.
- **Motion & interaction:** Tailwind transitions for state changes; `motion/react` only for unmount exits, `layout`, `height: auto`, or scripted sequences (`motion-presets.ts` or local named constant). Reorderable lists/tables/boards use `ReorderHandle` (`reorderColumn` in tables), no separate move buttons.
- **React & tooling:** Render linkable actions as `<Link>` via `<Button render={...}>`; URL-targetable sheets also open in a new tab. With React Compiler, `useMemo`/`useCallback` are rarely needed. Provide context as `<XContext value>` and read with `use(XContext)`. Stories live in `stories/<component>.stories.tsx`. Log with `console.info`/`console.debug` (`console.log` temporarily only).
- **Translations:** Route all UI text through `t('c:key')`; template components never read `common.app.json` ([locales](../shared/locales/README.md)). `__DEV_TOOLS__`-only UI stays plain English. Build dynamic keys with template literals over `as const` arrays, validate external keys with `isTKey` + fallback, pass built keys to `Trans` via `KeyedTrans`, and rename keys with `pnpm cella i18n rename` ([key conventions](../shared/locales/README.md#key-conventions)).

### Process, scripts & skills

- **Dependencies:** Keep vetted libraries at security boundaries (encryption, signatures, auth protocols, parsers; sole exception: `totp-core.ts`). Replace packages with own code only for small readable plumbing.
- **Alignments:** Ship `cella/alignments/<id>/` in the same PR as every breaking change, and as every change to how a reference module (`attachment`, `bundle`, `organization`) is written: no upgrade merges an app's own modules ([alignments](./alignments/README.md)).
- **Temporary scripts & plans:** One-off scripts go in gitignored `.scratch/`; committed scripts require an end-to-end caller (otherwise delete). Write `.todos/` plans only for multi-session or decision-gated work (no scripts in `.todos/`); when built, move whole to `.todos/archive/` with a dated summary line on top.
- **Accessibility:** Audit WCAG 2.2 AA with `pnpm cella a11y` ([a11y-review](./skills/a11y-review/SKILL.md)); agent decisions stay provisional until a person confirms them.
- **Skills:** `cella/skills/` holds all template skills (merged into apps on upgrade); `verify` owns stack setup and scratch Playwright drivers. Update any affected skill in the same PR when commands, files, or log lines change.

## Style & naming

### Code, comments & prose

- **Tooling & casing:** Biome formats/lints (`pnpm lint:fix`); `pnpm cella style` enforces prose, comment, doc, and cast rules. Use Zod v4 (`import { z } from 'zod'`, `@hono/zod-openapi` in backend). Casing: `camelCase` vars/functions/constants (Biome rejects `ALL_CAPS` globals), `PascalCase` components, `kebab-case` files, `snake_case` i18n keys.
- **Function style & file order:** A top-level function with a body is a `function` declaration, and a `const` arrow holds one expression (a const with its own type keeps its arrow). A private function stands below its first caller, a constant above its use; tests, stories and mocks keep helpers on top (`pnpm cella style --fix` rewrites both). A file with one main function starts with it, then its parts in call order. A file of equal functions groups them by subject.
- **When to split a file:** Look from 250 lines, or when the file name does not cover an export. Exports move out when most of their importers need nothing else in the file, the two files would not import each other, and the new file has a name of its own. A main function keeps its parts at any length. Query, schema, route, handler and config files split by resource.
- **Functions over factories:** Prefer plain composable functions; use `createX(config)` only to bind long-lived shared state across many call sites (e.g. QueryClient mutation options).
- **JSDoc:** Backend exports take a one-line JSDoc (plus `@param`/`@returns`/`@throws` when units, empty/null cases, or rejections are non-obvious); frontend exports take one line or none when self-evident. No file-level comments above imports. Comments over three lines attach to a declaration or local block; document cross-file mechanisms on the enforcing declaration.
- **Comment budget:** Keep member/local comments to one line of non-obvious contract or rationale (always document `unknown`, `any`, or bare primitives; never duplicate comments across files; put change history in commits). Keep valid existing facts while trimming to this budget.
- **Plain technical English:** Never use em dashes (U+2014). Avoid contrast/history filler in comments (`instead`, `rather than`, `previously`, `used to`, `maybe`, `we should`), vague agent jargon (`load-bearing`, `authoritative`, `seam`, `land`, `surface`, `wiring`, `scaffold`, `floor`, `decisive`, `genuinely`, `cleanly`, `honest take`, `silently`), and literary substitutes (`identifies`/`matches`/`holds`/`lists`/`specifies` not `names`; `deleted` not `leaves`; `durable`/`ephemeral signal` not `counted`; `sync counters` not `books`; `jitter window` not `spread window`; `normal path`/`recovery`/`full reset` not `core`/`mid`/`lost case`). Put reason and consequence in two sentences, most important first (`pnpm cella style` flags long `, so` tails).
- **Template vs. app:** Use `template` for Cella, `app`/`app-owned`/`app-specific` for derived projects, `upgrade` for `pnpm cella upgrade`, and `breaking` for upstream changes requiring app work. Never hardcode the product name in `backend/src`, `shared/src`, or `frontend/src` (derive from `appConfig.slug`/`name`).

### Names by shape

| Category | Convention |
| --- | --- |
| `type` vs `kind` | `type` selects a shape (`entityType`, `<entity>.<action>`, union discriminant, `contentType`); `kind` classifies values sharing one shape (`actors.kind`, `tokens.kind`) |
| `materialize` | Only Yjs converting collaborative state into durable entity data; elsewhere use `persist`, `provision`, `create`, or `resolve` |
| Functions | SQL conditions end in `Where` (never `Predicate`/`Filter`); throwing guards, and lookups that throw a 4xx, are `require<What>` and may return what they checked; validators are `validate<What>` (never `assert<What>`); boolean checks read as statements (`readsWholeChannel`, `mayAssignRole`) |
| Verbs | Stored rows, objects and DELETE operations are `delete` (an item out of memory is `remove`, one cache entry `drop`, a whole cache or a field `clear`); a value stored and handed out is `issue` (tokens, sessions, links, signing keys), a new value in memory `generate` (ids, API keys), rows and objects `create`, never `mint`; a database query that may miss is `find`, a network request `fetch`, a cached copy `load`, local input or a permission decision `read`; writing a row is `record`, updating memory `note` |
| Booleans | Vars/params use adjectives, participles, or statements (`open`, `changed`, `showsBadge`, never bare nouns like `size`/`paste`). Columns/fields/props/options use bare adjectives (`archived`, `disabled`), verb prefix for behavior (`hideClose`), `is` for nouns (`isSystemAdmin`), feature name for switches (`focusView`). Keep existing wire/storage names |
| Collections & units | Lists/Sets: plural nouns (`removedIds`; closed lists plural of type e.g. `actorKinds`, prefixed if taken e.g. `knownAuthMethods`). Maps/records: `<value>By<Key>`. Durations/byte limits end in unit (`toastMs`, `maxBodyBytes`). Moments: `<verb>At` (ISO in DB/wire, ms in-process; suffix other units like `expiresAtSeconds`) |
| Types & modules | `XModel`/`InsertXModel` for Drizzle rows only. Zod types drop `Schema` (`<Verb><Noun>Input`, `<X>Response`; `z.input`/`z.output` only when differing from `z.infer`). Option bags: `XOpts` (backend), `XOptions` (frontend/`shared`). Narrower variants take narrower names. Multi-param generics use descriptive names (`TRow`, `TEntityType`); single-use params become constraints. Export types only when imported elsewhere (`pnpm unused`). Name modules by domain role (`tab-coordinator`, not `leader-lease`) |

### Domain vocabulary

Reserve these terms for one meaning across code and docs (see [Permissions vocabulary](./docs/PERMISSIONS.md#vocabulary) and [Sync engine](./docs/SYNC_ENGINE.md#selective-sync)):

| Group | Reserved terms |
| --- | --- |
| **Permissions** | `channel` (container entity, never a transport), `own`/`owner`, `scope`, `grant` (giving a role is `assign`; OAuth grant stays in OAuth), `binding`, `participant`, `visitor` (unauthenticated request), `read` (actor permission action; clients `fetch`, API runs a `database query`, CDC `reads the WAL`) |
| **Sync & messaging** | `sync`, `captured table` (CDC-read), `tracked` (`seenTrackedProductTypes` only), `lane`, `counter` (system-bumped) vs `version` (release/schema bump), `change` (WAL/stream edit), `activity` (recorded history, never a log), `signal` (non-row stream frame; param `signal` is `AbortSignal`), `notification` (inbox/push/email), `thread` (grouping notification), `notice` (`pg_notify`), `message` (cross-process/tab; `frame` on stream), `event` (in-process), `log` (logger or Yjs update log), `provenance` (write-tx metadata), `leader tab`/`election` (SSE) |
| **Request outcomes** | `reject` (the server does not carry out a request; never `refuse`), `response`/`respond`/`return` (what a server sends back; never `answer`), `deny`/`denied` (the permission engine's decision), `decline` (a person says no), `decide` (a person approves or declines something pending), `invalid` (a 400 for a bad value), `blocked` (a state that keeps rejecting until it ends), `forbidden` (the 403 error type only). `pnpm cella style` flags `refuse` and `answer` in every file, path and locale key |
| **Entities & UI** | `tool`/`slot`/`consumer` (UI placements; write "MCP tool" in full), `mark` (seen state or logo mark; stale cache is `invalidated`, UI count is `badge`), `marker` (CLI comment: review marker, `// fork:`), `live` (realtime) vs `active` (ongoing session/key) vs `existing` (not deleted), `draft` (unpublished row or waiting invitation; form drafts are `unsaved values`), `link code`/`short link` (row's one permanent link) vs `share` (visitor state), `submission` (stored contact/info/waitlist row; `request` is HTTP), `service` (deployed process by name: API, CDC, Yjs relay, MCP, OAuth, jobs) vs `worker` (browser/service/test worker only) |

**Qualified nouns:** Never leave `key`, `token`, `tab`, `page`, `connection`, `admin`, `role`, `challenge`, `window`, or `environment` bare in prose (write API/limiter/browser key, access/page token, browser/page tab, list/docs page, SSO/database connection, org/system admin, channel role, database login, passkey/MFA challenge, digest window, env vars).

### Docs & READMEs

- No inline code in link labels (`[define.ts](./define.ts)`). Scope lines stay at most 2 lines (~200 chars), linking foundational tech inline. Keep prose paragraphs at most 80 words; list 5+ parallel facts (`pnpm cella style` checks these).
- READMEs explain concepts, terms, lifecycle, guarantees, failure behavior, and extension/ops steps. Keep constants, timings, status codes, function names, lock modes, and race details in declaration comments (exception: failure-mode tables list handling functions).
- **Single owner per concept:** `AGENTS.md` states rules and links docs (docs never link back to `AGENTS.md`); package READMEs own tools/commands; skills own judgment steps; code-folder READMEs cover subfolders/groups and boundaries, not every file. State each pipeline half and consequence chain once; link only where skipping would block or break the reader.

## Testing

- Verify every change (reported in PR); committing a test is separate. Fix bugs at the shared cause and check sibling callers/exits before closing.
- Commit a test only for one of the four reasons in [Testing](./docs/TESTING.md#goals) (proves an attack fails, reproduces a shipped bug, pins a cross-module/app contract, or checks a wide table-driven rule). Never add mirror tests; perf, UI, and refactor PRs add none by default.
- Backend tests read SDK responses via `call()`/`dataOf()` and raw responses via `sdk/zod.gen` (no casts). Suites: [Variants](./docs/TESTING.md#variants).

## Commits & PRs

- Use `git` and `gh` with Conventional Commits (`feat:`, `fix:`, `chore:`, `refactor:`; security fixes use `fix(security):`). Keep PRs scoped with concise descriptions, linked issues, and passing checks.
- **Review markers:** `pnpm check` and the commit hook add `review:unreviewed` to new files. Only a person raises the status; never write one or alter an existing stamped marker.
- **PR size:** When a PR adds more lines than it removes, end its description with `## Size`: the table from `pnpm cella stats --since origin/main --md`, plus one line per growing kind explaining why (comment share for source; which of the four reasons in [Testing](#testing) each new test file serves). Omit on app upgrade PRs.

## Worktrees & Commands

### Worktrees & agent sessions

- Run `pnpm install` in each worktree; never link another checkout's `node_modules` (relative workspace links break). Remove worktrees after PR merge.
- At most two worktrees may run a stack simultaneously; count active stacks first and stop stacks/containers when done ([Worktree stacks](./skills/verify/SKILL.md#worktree-stacks)).
- When multiple agents share a checkout, run only brief-scoped tests; the coordinator runs `pnpm check` once edits land. Restart stalled agents naming partial work; report to the developer after three unproductive fix rounds.
- Never let unattended commands wait on prompts (pass flags/env vars); pipe background/long command file output through `head -c <bytes>`.

### Commands

| Command | Purpose |
| --- | --- |
| `pnpm dev` | Start all dev servers (starts Postgres via `pnpm docker`). Never pass `--port`. Configured ports belong to the developer; use the running stack or run attached to your session with `DEV_PORT_OFFSET=50 pnpm dev` (never `nohup`), stopped via `DEV_PORT_OFFSET=50 pnpm stop` ([verify](./skills/verify/SKILL.md)) |
| `pnpm stop` | Stop this checkout's dev stack and watchers (Postgres stays up; `pnpm docker:down` stops it) |
| `pnpm check` | Run `sdk`, typecheck, React Compiler check, config/permissions write, review markers, `lint:fix` (Biome, class sort, `pnpm cella style [paths]`), and `unused` (knip) |
| `pnpm lint:types` | Type-aware Biome rules (`biome.types.jsonc`, e.g. floating promises); run before PRs |
| `pnpm generate` / `pnpm sdk` | Generate Drizzle migrations / regenerate OpenAPI spec and SDK |
| `pnpm seed` / `pnpm test` | Seed test data / run full Vitest suite with coverage summary |
| `pnpm testbed` | Seeded app on isolated DB and ports (`pnpm testbed -- <cmd>`, `pnpm testbed stop`) |
| `pnpm cella brand` | Regenerate brand CSS, colors, logos, and images from `brand/` (never edit outputs) |
| `pnpm cella infra` / `bench` / `pentest` | Deployment CLI ([Infra CLI](./infra/README.md)), load tests ([Load testing](../backend/bench/README.md)), pre-release security scan (`pentest report`) |
| `pnpm cella` / `pnpm story` / `pnpm studio` | CLI (`@cellajs/cli`), Storybook, Drizzle Studio |
