<!-- review:reviewed -->
# Multi-tenancy

This page explains how tenant data stays isolated.

### TL;DR

The application enforces tenant isolation on its own by authenticating actors, scoping every query to the active tenant, and evaluating [permissions](./PERMISSIONS.md). PostgreSQL row-level security (RLS) adds a second safety net on tenant content tables to catch application bugs, never to replace application authorization.

## Security contract

Application authorization must remain sound even if RLS is disabled: removing RLS must never broaden any query. Every lookup filters by tenant (from the route guard or parent row), and every organization-bound product query filters by its organization, whose ID is also its tenant's ID.

A tenant and its organization share one ID and stay two rows: the tenant row holds the state system admins manage (status, expiry, restrictions, sign-in methods), and the organization row holds what its org admins edit (name, slug, settings).

Channel, membership, and account tables rely solely on application checks. On product and collaborative-document tables, application checks and RLS backstop each other **across tenants**, never within one tenant:

- **RLS absent, app intact:** Guards, permissions, and filters still block cross-tenant access.
- **Wrong-tenant app query, RLS active:** Reads hide other tenants (though a transaction opened for the wrong tenant still reads that tenant); writes fail or affect zero rows.
- **Same-tenant permission bug:** RLS cannot help because the row belongs to the active tenant.

## What RLS covers

Every table with `organization_id` is under RLS (product tables, `yjs_documents` and `yjs_updates` in the template) unless an allowlist lists it. Channel, membership, and account tables have no RLS and rely on guards and permissions.

A table outside RLS is allowlisted with a documented reason (apps register exclusions in `appTenantTablesOutsideRls` in `backend/src/db/tables.app.ts`); release verification requires the tenant policy on every other table with `organization_id`. Every table with a foreign key to an organization or a tenant-scoped table must carry its own `organization_id` (only a few allowlisted cross-tenant template tables omit it; app tables never do), and every product must declare a channel parent.

## Tenant helpers

Product reads and writes run inside `backend/src/db/tenant-transaction.ts`, which opens a transaction setting the active tenant for RLS. Protected queries outside a tenant helper return zero rows on read and fail or affect zero rows on write:

- `tenantRead` / `tenantWrite`: Request-scoped product reads and writes.
- `tenantReadById` / `tenantWriteById`: Tenant IDs no request input identifies (importable only from files allowlisted in `biome.jsonc`).
- `tenantRead` with `organizationId`: Routes without `tenantGuard`; opens the org's tenant only for an actor bound there (404 otherwise).

Keep all queries inside the callback; product queries filter soft-deleted rows themselves. Nested helpers for the same tenant join the transaction (writes use a savepoint); opening a different tenant or calling inside a non-tenant transaction (such as `writeTransaction`) is rejected.

## Tenant policy

Each RLS table carries one policy across all commands (declared via `backend/src/db/rls-helpers.ts`): `runtime_role` reads and writes only rows whose `organization_id` matches the transaction's tenant, and none when unset. **RLS checks only the tenant, never the actor.**

Database constraints and triggers backstop guards and RLS:

| Guarantee | Enforced by | Caveat |
| --- | --- | --- |
| One organization per tenant | `organizations.id` keys to `tenants.id` (same ID, created with it); `organization_id` FKs to `organizations` on product and membership tables | Does not authorize the actor |
| Channel references stay in-tenant | Composite `(organization_id, <channel>_id)` FKs plus a check binding `channel_id` to its `channel_type` column | Excludes host ID arrays, polymorphic IDs, and nulls |
| Immutable product identity | Triggers lock `organization_id`, tombstones once set, and stored file buckets/keys | Nested ancestors may still move inside the tenant |
| Immutable auth and machine records | Triggers lock tenant kind, session account, identity provider/subject, API key hash/scopes, and LTI context/tab channel; revocation is write-once and expiry only moves earlier | Does not block `runtime_role` delete-and-reinsert |
| Membership identity and audit history | Triggers lock membership identity and restrict writes or truncates on `system_roles`, `activities`, and sync tables to `admin_role` | `admin_role` can still delete activities |

## Database logins

Requests run under restricted logins bound by RLS; cross-tenant maintenance runs as the table owner (`admin_role`), which bypasses RLS. App system admins still run as `runtime_role`.

| Login | RLS | Used by |
| --- | --- | --- |
| `runtime_role` | Enforced on product and collaborative-document tables | API requests, visitor reads (`visitorTenantRead`), and enabled services |
| `yjs_role` | Enforced on product and collaborative-document tables | Yjs relay (writes only documents, update logs, and rate limits) |
| `admin_role` | Bypassed as table owner | Migrations, seeds, retention, tenant removal, and CDC replication |

`pnpm migrate` creates all three logins locally; deploys provision them and re-grant exact per-table privileges on every release (failing if any excess privilege remains). `getMaintenanceDb()` throws inside HTTP requests and is restricted by Biome allowlist; API deployments that do not run migrations or jobs can omit the maintenance connection.

## Tenant kinds

A tenant's `kind` is immutable after creation and controls feature participation via `appConfig.tenantKinds`:

- **`live`:** Production customer tenants (self-serve signup and seeds).
- **`test`:** Staff and automated tests (excluded from public counts and hidden behind a system admin filter).
- **`demo`:** Throwaway visitor tenants (`createDemo` while `has.demos` is enabled). Holds one [anonymous account](./authentication/SESSIONS.md#anonymous-sessions) as organization admin, cannot send invitations or change a slug, deletes on sign-out, and expires after `retention.demoTenantDays` (seed demo data in an `organization.created` handler).

## Tenant lifecycle

A tenant's status is `active`, `suspended`, or `deleted`. Any non-active or expired (`expiresAt`) tenant blocks all access (`tenantGuard`, hidden memberships on user routes, SSO/LTI launches, and member imports) immediately in the writing process and within seconds elsewhere.

Deleting an organization (or ending a contract as a system admin) marks its tenant `deleted`, hides it from members, and closes open SSE streams. System admins can restore a tenant to `active` or set `expiresAt`. Once the deleted-tenant retention window or `expiresAt` passes, the tenant removal job deletes the tenant and its organization.

## Verification

Every release runs `runtime-privileges.ts` and `verify-database.ts` in the migrations' transaction to enforce exact per-table grants and table ownership. A finding rolls the release back. Catalog tests inspect RLS and schema constraints, security boundary tests probe cross-tenant and cross-org reads, and `pnpm test:core:runtime` executes core tests directly under `runtime_role`.
