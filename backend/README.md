<!-- review status:unreviewed -->
# backend

Hono API server on PostgreSQL (Drizzle ORM): authentication, entity CRUD, file uploads, real-time sync, and all server-side business logic. Runs as part of `pnpm dev`.

## Dependencies

rolldown bundles the backend into `dist/`, and the production image installs only `dependencies` (`pnpm install --prod`). So
`dependencies` lists the packages the bundle loads from disk ([keep-on-disk.ts](../shared/src/service/keep-on-disk.ts)), and every
other package is a devDependency, runtime libraries included. The build throws on a `dependencies` entry it would inline.
`pnpm unused` (knip) reports unused files, plus unused and unlisted packages, across the workspaces.

## Query module conventions

Database access for a module lives in `<module>-queries.ts`. Operations and handlers assemble
authorization and request filters, then call these query functions. Business rules, HTTP response
shaping, notifications, and cache invalidation stay outside query modules.

A module's `helpers/` holds database-free code only: key formats, crypto, cookies, URL or HTML
building, column selections. A function that reads or writes is a query. One that combines queries
with rules, permission checks or side effects is an operation, also when only other operations
call it.

Biome enforces the `helpers/` rule by import: a file under `helpers/` cannot import `#/db/db`, a
`*-queries` file, a file under `operations/`, or the context types that carry the connection
(`DbContext`, `ActorContext`, `OrgContext`, `UserContext`). `RequestContext`, for a helper that
reads headers or cookies, stays allowed.

When adding or changing a query:

- Accept `ctx` as the first argument and read database, tenant and organization values from
  `ctx.var` inside the function. The context boundary then stays visible.
- Accept one options object as the second argument. Name its type `<FunctionName>Opts` in an
  interface next to the function when it has three or more fields, a field needs a comment, or two
  functions share it; one or two plain fields are typed inline in the signature. No positional
  arguments.
- Name by returned value: `find*` for rows, `count*` for aggregates, `get*` for computed values or
  projections, `insert*` / `update*` / `delete*` for writes. Reserve `build*Query` for a builder the
  calling code must extend.
- Put a lookup in the module that owns the returned data and reuse it from auth, system, and other
  modules; never copy the same join into several query modules.
- Limit tenant or organization writes to the request's tenant or organization in the SQL
  condition, even when a guard or RLS policy already checked access. Return only the fields the
  operation needs for post-write verification.

List queries own their filters, ordering, limit, offset, and total strategy. Name them
`find<Entity>Paginated` and return `WindowRows<T>` as `{ items, total }` through
`resolveListTotal`, which runs item and total reads concurrently. The handler turns that window
into the page a client reads (`results`, `nextPageToken`, `totalSize`) with `readListPage`, which
opens the page token and decides the window; a query never sees a token:

- `pageLength` when a delta page exposes no collection total.
- `counter` only when an eligible precomputed counter exactly matches the requested filters.
- `exact` for filtered or otherwise narrower collections.

Every list query paged by offset uses `getOrderColumns` with allowlisted columns and a unique
tie-breaker. Use `pick(table, keys)` for direct table-column allowlists and an explicit map for
aliases, joins, or SQL expressions; `append` adds fixed trailing order expressions. A list's
sortable fields and default order live only in its request schema (`orderByQuerySchema`): the
query takes the parsed sort and order as given, and the frontend reads the same fields and default
from the generated SDK.

A query defect that affects behavior gets a focused regression test beside the query or in
`backend/tests`. Database uniqueness still needs a schema constraint and generated migration; an
application lookup alone is not concurrency-safe.
