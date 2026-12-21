<!-- review:unreviewed -->
# Multi-tenancy

How tenant data stays isolated: application authorization, [row-level security](https://www.postgresql.org/docs/current/ddl-rowsecurity.html), database logins, tenant kinds, and lifecycle.

### TL;DR

The application enforces tenant isolation on its own by authenticating actors, scoping every query to the active tenant, and evaluating [permissions](./PERMISSIONS.md). PostgreSQL row-level security (RLS) adds a second safety net on tenant content tables to catch application bugs, never to replace application authorization.

## Security contract

Application authorization must remain sound even if RLS is disabled: removing RLS must never broaden any query. Every lookup filters by tenant (from the route guard or parent row), and every organization-bound product query filters by both tenant and organization.

Channel, membership, and account tables rely solely on application checks. On product and collaborative-document tables, application checks and RLS backstop each other **across tenants**, never within one tenant:

- **RLS absent, app intact:** Guards, permissions, and filters still block cross-tenant access.
- **Wrong-tenant app query, RLS active:** Reads hide other tenants (though a transaction opened for the wrong tenant still reads that tenant); writes fail or affect zero rows.
- **Same-tenant permission bug:** RLS cannot help because the row belongs to the active tenant.

## What RLS covers

Migrations enable RLS on every registered product table and on tenant-scoped resource tables (`attachments`, `yjs_documents`, and `yjs_updates` in the template). Channel, membership, and account tables have no RLS and rely on guards and permissions.

Any other table with `tenant_id` must be allowlisted outside RLS with a documented reason (apps register exclusions in `appTenantTablesOutsideRls` in `backend/src/db/product-tables.app.ts`); release verification rejects unlisted tables. Every table with `organization_id` or a foreign key to a tenant-scoped table must carry its own `tenant_id` (only a few allowlisted cross-tenant template tables omit it; app tables never do), and every product must declare a channel parent.

## Tenant helpers

Product reads and writes run inside `backend/src/db/tenant-transaction.ts`, which opens a transaction setting the active tenant for RLS. Protected queries outside a tenant helper return zero rows on read and fail or affect zero rows on write:

- `tenantRead` / `tenantWrite`: Request-scoped product reads and writes.
- `tenantReadById` / `tenantWriteById`: Non-request jobs, webhooks, or stored tenant IDs (importable only from files allowlisted in `biome.jsonc`).
- `tenantRead` with `organizationId`: Routes without `tenantGuard`; opens the org's tenant only for an actor bound there (404 otherwise).

Pass `includeDeleted` to reach soft-delete tombstones, and keep all queries inside the callback. Nested helpers for the same tenant join the transaction (writes use a savepoint); opening a different tenant or calling inside a non-tenant transaction (such as `writeTransaction`) is rejected.

## Tenant policy

Each RLS table carries one policy across all commands (declared via `backend/src/db/rls-helpers.ts`): `runtime_role` reads and writes only rows matching the transaction's tenant, and none when unset. **RLS checks only the tenant, never the actor.**

Database constraints and triggers backstop guards and RLS:

| Guarantee | Enforced by | Caveat |
| --- | --- | --- |
| Tenant and organization match | Composite `(tenant_id, organization_id)` FKs on product and membership tables; unique `organizations.tenant_id` (one org per tenant) | Does not authorize the actor |
| Channel references stay in-tenant | Composite `(tenant_id, <channel>_id)` FKs plus a check binding `channel_id` to its `channel_type` column | Excludes host ID arrays, polymorphic IDs, and nulls |
| Immutable product identity | Triggers lock `tenant_id`, `organization_id`, tombstones once set, and stored file buckets/keys | Nested ancestors may still move inside the tenant |
| Immutable auth and machine records | Triggers lock tenant kind, session account, identity provider/subject, API key hash/scopes, and LTI context/tab channel; revocation is write-once and expiry only moves earlier | Does not block `runtime_role` delete-and-reinsert |
| Membership identity and audit history | Triggers lock membership identity and restrict writes or truncates on `system_roles`, `activities`, `sync_state`, and `sync_incidents` to `admin_role` | `admin_role` can still delete activities |

## Database logins

Requests run under restricted logins bound by RLS; cross-tenant maintenance runs as the table owner (`admin_role`), which bypasses RLS. App system admins still run as `runtime_role`.

| Login | RLS | Used by |
| --- | --- | --- |
| `runtime_role` | Enforced on product and collaborative-document tables | API requests, visitor reads (`visitorTenantRead`), and enabled services |
| `yjs_role` | Enforced on product and collaborative-document tables | Yjs relay (writes only documents, update logs, and rate limits; reads only auth rows) |
| `admin_role` | Bypassed as table owner | Migrations, seeds, retention, tenant removal, and CDC replication |

`pnpm migrate` creates all three logins locally; deploys provision them and re-grant exact per-table privileges on every release (failing if any excess privilege remains). `getMaintenanceDb()` throws inside HTTP requests and is restricted by Biome allowlist; API deployments that do not run migrations or jobs can omit the maintenance connection.

## Tenant kinds

A tenant's `kind` is immutable after creation and controls feature participation via `appConfig.tenantKinds`:

- **`live`:** Production customer tenants (self-serve signup and seeds).
- **`test`:** Staff and automated tests (excluded from public counts and hidden behind a system admin filter).
- **`demo`:** Throwaway visitor tenants (`createDemo` while `has.demos` is enabled). Holds one [anonymous account](./authentication/SESSIONS.md#anonymous-sessions) as organization admin, cannot send invitations, deletes on sign-out, and expires after `retention.demoTenantDays` (seed demo data in an `organization.created` handler).

## Tenant lifecycle

A tenant's status is `active`, `suspended`, or `deleted`. Any non-active or expired (`expiresAt`) tenant blocks all access (`tenantGuard`, hidden memberships on user routes, SSO/LTI launches, and member imports) immediately in the writing process and within seconds elsewhere.

Deleting an organization (or ending a contract as a system admin) marks its tenant `deleted`, hides it from members, and closes open SSE streams. System admins can restore a tenant to `active` or set `expiresAt`. Once the deleted-tenant retention window or `expiresAt` passes, the tenant removal job deletes the tenant and all its data.

## Verification

Every release runs `runtime-privileges.ts` and `verify-database.ts` after migrations to enforce exact per-table grants and table ownership. Catalog tests inspect RLS and schema constraints, security boundary tests probe cross-tenant and cross-org reads, and `pnpm test:core:runtime` executes core tests directly under `runtime_role`.
