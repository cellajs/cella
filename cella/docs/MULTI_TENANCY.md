<!-- review:unreviewed -->
# Multi-tenancy

This page explains how tenant data stays isolated: application checks, [row-level security](https://www.postgresql.org/docs/current/ddl-rowsecurity.html), database logins, tenant kinds, and lifecycle.

### TL;DR

The application enforces tenant isolation on its own by authenticating actors, scoping every query to the active tenant, and evaluating [permissions](./PERMISSIONS.md). PostgreSQL row-level security (RLS) adds a second safety net on tenant content tables to catch application bugs, never to replace application authorization.

## Security contract

Application authorization must remain sound even if RLS is disabled or misconfigured: removing RLS must never broaden any query. Every lookup filters by tenant (from the route guard or parent row), and every organization-bound product query filters by both tenant and organization.

Channel, membership, and account tables rely solely on application checks. On product and collaborative-document tables, application checks and RLS backstop each other across tenants, never within a single tenant:

| Failure scenario | Outcome |
| --- | --- |
| RLS is absent; application authorization is intact | Guards, permissions, and query filters still block cross-tenant access |
| Application read targets the wrong tenant; RLS is active | RLS hides all tenants except the transaction's tenant (a transaction opened for the wrong tenant still reads that tenant) |
| Application write targets another tenant or omits it; RLS is active | RLS rejects the write, or the statement affects zero rows |
| Permission bug exposes data within the active tenant | RLS cannot help because the row belongs to the active tenant |
| Both application filters and RLS fail | Cross-tenant isolation can fail |

## What RLS covers

RLS protects tables storing tenant content. Migrations enable it on every registered product table and on tenant-scoped resource tables (`attachments`, `yjs_documents`, and `yjs_updates` in the template).

| Tables | RLS | Primary access control |
| --- | --- | --- |
| Product entities | Enforced for reads and writes inside one tenant | Guards, tenant filters, and permissions |
| Channel entities | None | Channel and organization guards plus permissions |
| Memberships | None | Membership operations and permissions |
| Resources | Enabled only on tenant-data tables listed in migrations | Owning module and guards |

Any other table with a `tenant_id` column must be explicitly allowlisted outside RLS with a documented reason; release verification rejects unlisted tables. Apps register their own exclusions in `appTenantTablesOutsideRls` in `backend/src/db/product-tables.app.ts`.

Any table with `organization_id` or a foreign key to a tenant-scoped table must carry its own `tenant_id` (enforced by release verification). Only a few explicitly allowlisted cross-tenant template tables (such as multi-tenant user sign-in tables) omit it; app tables never do. Every product must declare a channel parent in the hierarchy so every product row belongs to both a tenant and a channel.

## Tenant helpers

Product reads and writes run inside helpers from `backend/src/db/tenant-transaction.ts`, which open a transaction setting the active tenant for RLS. Protected queries run outside a tenant helper return zero rows on read and fail or affect zero rows on write:

- `tenantRead`: Request-scoped product reads.
- `tenantWrite`: Request-scoped creates and updates.
- `tenantReadById`: Non-request reads (jobs, webhooks, or tenant IDs from stored rows such as notification fan-out). Importable only from files allowlisted in `biome.jsonc`.
- `tenantWriteById`: Read-write sibling for scheduled jobs operating on one tenant's rows.
- `tenantRead` with `organizationId`: Routes without `tenantGuard`. Opens the organization's tenant only for an actor bound there; returns 404 otherwise.

Pass `includeDeleted` to reach tombstones (required for soft deletes, since RLS applies the same policy to written rows). Keep all database queries inside the callback. Calling a helper inside a transaction for the same tenant joins it (reads directly; writes as a savepoint that fails independently). Opening a different tenant or calling inside a non-tenant transaction (such as `writeTransaction`) is rejected.

## Tenant policy

Each RLS table carries one policy across all commands: `runtime_role` reads and writes only rows matching the transaction's tenant, and none when unset. New RLS tables declare this policy with `backend/src/db/rls-helpers.ts`. **RLS verifies only the tenant, never the actor.** Permissions stay in the permission engine.

RLS operates alongside guards, foreign keys, and triggers:

| Guarantee | Enforced by | Not covered |
| --- | --- | --- |
| Actor can perform the action | Guards and the permission engine | Every mutation path must invoke them |
| Initial tenant and organization | Derived from guarded context; RLS rejects wrong-tenant inserts | Policy trusts the tenant set on the transaction |
| Update or delete targets | Queries filter by guarded IDs and channels; RLS confines statements to the tenant | Channel-level scoping within a tenant remains the app's job |
| Tenant and organization match | Composite `(tenant_id, organization_id)` FK on product and membership tables. A tenant holds strictly one organization, enforced by a unique key on `organizations.tenant_id` (verified at release). | Does not authorize the actor |
| Channel references stay in-tenant | Composite `(tenant_id, <channel>_id)` FKs on ancestor, membership, invitation, and LTI channel columns, plus a check constraint binding `channel_id` to its `channel_type` ID column | Host ID arrays, polymorphic IDs (`entity_id`, notification `channel_id`), and null IDs |
| Immutable product identity | Triggers lock `tenant_id`, `organization_id`, tombstones once written, and stored file buckets/keys | Does not validate initial inserts; nested ancestors may change inside the tenant |
| Immutable auth and machine records | Triggers lock tenant kind, session account, identity provider/subject, API key hash/scopes, and LTI context/tab channel. Revocation is write-once; expiry only moves earlier. | Does not validate inserts; `runtime_role` can still delete and re-insert rows |
| Membership identity and audit history | Triggers lock membership identity columns and restrict writes or truncates on `system_roles`, `activities`, `sync_state`, and `sync_incidents` to `admin_role` | `admin_role` can still delete activities |

## Database logins

Requests execute under restricted logins bound by RLS. Cross-tenant operations (migrations, retention, CDC) run under the table owner, which bypasses RLS.

| Login | RLS | Used by |
| --- | --- | --- |
| `runtime_role` | Enforced on product and collaborative-document tables | API requests and enabled services |
| `yjs_role` | Enforced on product and collaborative-document tables | Yjs relay: writes only documents, update logs, and rate limits; reads only authorization rows |
| `admin_role` | Bypassed as table owner | Migrations, seeds, nightly retention, due-tenant removal, and CDC replication/sequencing |

App system admins are not `admin_role`: their requests run as `runtime_role` like every other request.

Local databases create all three logins via `pnpm migrate`. Deployed databases provision them via the deploy engine (`admin_role` at the provider's widest level; the other two at its narrowest). Every release revokes excess privileges, re-grants per-table access, and fails if any login retains more.

The maintenance connection never serves HTTP requests: `getMaintenanceDb()` throws inside a request, and Biome blocks its import in `backend/src` outside files allowlisted in `biome.jsonc`. Visitor reads run under `visitorTenantRead` as `runtime_role`. API deployments that do not run migrations, seeds, or retention can omit the maintenance connection.

## Tenant kinds

A tenant's `kind` is immutable after creation (enforced by the database) and controls participation in features via `appConfig.tenantKinds`:

- **`live`:** Production customer tenants (created by self-serve signup and seeds).
- **`test`:** Staff and automated test runs (excluded from public counts and hidden behind a filter in system admin lists).
- **`demo`:** Throwaway visitor tenants (created only by `createDemo` while `has.demos` is enabled).

A demo tenant holds one [anonymous account](./ANONYMOUS_SESSIONS.md) as organization admin. Seed demo content in an `organization.created` handler when `kind === 'demo'`. Signing out deletes the organization (running `organization.deleted` handlers); otherwise demos expire after `retention.demoTenantDays`. Demo tenants cannot send invitations so third parties are never emailed.

## Tenant lifecycle

A tenant's status is `active`, `suspended`, or `deleted`. Any non-active or expired (`expiresAt`) tenant blocks all access: `tenantGuard` rejects requests, memberships are excluded on other routes, and SSO/LTI sign-ins, launches, and member imports stop. Changes take effect immediately in the writing process and within seconds in other processes.

Deleting an organization marks its tenant `deleted`, as can a system admin when a contract ends. The organization disappears from members' lists and memberships, and open SSE streams close so client apps drop it.

System admins can restore a tenant by setting it `active`, or schedule an end date via `expiresAt` (demos always keep one). Once the deleted-tenant retention window or `expiresAt` passes, the tenant removal job deletes the tenant and all its data.

## Verification

Migrations establish the isolation boundary, and automated checks audit and attack it:

- **Per-release privileges (`runtime-privileges.ts`):** Re-grants `runtime_role` and `yjs_role` only the exact per-table privileges their code uses.
- **Release check (`verify-database.ts`):** Runs after migrations on every release; resets table ownership to `admin_role` if drifted and fails if `runtime_role` or `yjs_role` holds any ungranted attribute, membership, object, or privilege.
- **Catalog tests (`rls-security.test.ts`, `schema-verification.test.ts`):** Inspect the migrated schema without repairing it.
- **Boundary tests (`backend/tests/security/read-sweep.test.ts`, `cross-tenant.test.ts`, `cross-org.test.ts`):** Attack cross-tenant and cross-organization isolation.
- **Runtime suite (`pnpm test:core:runtime`):** Executes core tests directly under `runtime_role`.
