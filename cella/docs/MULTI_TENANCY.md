<!-- review:unreviewed -->
# Multi-tenancy

This page explains how tenant data stays isolated: which layer does what, how far the [row-level security](https://www.postgresql.org/docs/current/ddl-rowsecurity.html) backstop reaches, the database logins, and a tenant's kinds and lifecycle.

### TL;DR

The application keeps each tenant's data separate. It checks who makes a request, limits every query to the current
tenant and applies [permissions](./PERMISSIONS.md). PostgreSQL adds a second safety net for reads and writes of a
tenant's content. It catches application mistakes but is not the main access-control layer.

## Security contract

The application keeps tenants apart on its own, and RLS only backs it up. Authorization must stay correct with RLS absent or misconfigured: removing RLS broadens no application query. Every entity lookup takes its tenant into the query: the guard's, or that of the row that named the id. Every organization-bound product query carries a tenant and organization filter.

Channel, membership and account tables rely on the application alone. On product and document tables each layer catches the other's failure across tenants, never within one:

| What fails | What happens |
| --- | --- |
| RLS is absent, application authorization is correct | Guards, permissions, and query filters still deny |
| An application read names the wrong tenant, RLS is active | RLS hides every tenant but the one the transaction opened for. A transaction opened for the wrong tenant reads past it |
| An application write names another tenant or none, RLS is active | RLS refuses the row, or the statement touches no row |
| A permission bug exposes data within the active tenant | RLS cannot help because the row still matches the tenant |
| Application filters and RLS both fail | Cross-tenant isolation can fail |

## What RLS covers

RLS guards the tables that hold a tenant's content. The RLS migration enables it on every registered product table and on the resources that hold tenant data. The template protects `attachments`, `yjs_documents` and `yjs_updates`.

| Tables | RLS | What decides access |
| --- | --- | --- |
| Product entities | Reads and writes inside one tenant | Guards, tenant filters, and permissions |
| Channel entities | No RLS | Channel and organization guards plus permissions |
| Memberships | No RLS | Membership operations and permissions |
| Resources | RLS only when they hold tenant data and the migration lists them | Their module and guards |

Any other table with a `tenant_id` column stays outside RLS by name, on a list that gives each one's reason. The release verify refuses a tenant table on neither list, and your app names each of its own with its reason in `appTenantTablesOutsideRls` of `backend/src/db/product-tables.app.ts`.

A table with an `organization_id`, or a foreign key to a table with a `tenant_id`, carries a `tenant_id` of its own. The release verify refuses one without it. Only a few template tables go without, each named with its reason, such as a user's sign-in that spans tenants; an app table never does.

Every product row has a tenant and a channel it sits directly in: the hierarchy refuses a product without a channel parent.

## Tenant helpers

Product reads and writes run inside a tenant helper from `backend/src/db/tenant-transaction.ts`. The helper opens a transaction that names the tenant to the RLS policies. A protected read without one returns nothing, and a write without one is refused or touches no row. You pick a helper by what the work does:

- `tenantRead` for a request's product reads.
- `tenantWrite` for a request's creates and updates.
- `tenantReadById` for work whose tenant no request input names: a job, a webhook, or a tenant id taken from a stored row, as notification fan-out does. A module imports it only from a file `biome.jsonc` lists.
- `tenantWriteById`, its read-write sibling, for a scheduled job that works one tenant's rows.
- `tenantRead` with an `organizationId` for a route without `tenantGuard`. It opens that organization's tenant only for an actor bound there, and answers 404 otherwise.

Pass `includeDeleted` to reach tombstones too. Keep all database work inside the callback. A helper called inside a tenant transaction for the same tenant joins it: a write as a savepoint, which fails alone, and a read directly. One for another tenant is refused, and so is one inside a transaction no tenant helper opened, such as a `writeTransaction`.

## Tenant policy

The tenant policy is the rule RLS applies to each row. Each RLS table carries one policy for every command: a statement by `runtime_role` reads and writes only rows of the transaction's tenant, and none without one. A table you add to RLS declares it with the builder in `backend/src/db/rls-helpers.ts`. **The policy checks the tenant, never the actor.** Permissions stay in the permission engine.

A written row passes the same check as a read one. A soft delete writes a tombstone, so you run it with `includeDeleted`.

The policy works beside guards, foreign keys and triggers:

| What must hold | What holds it | What it leaves open |
| --- | --- | --- |
| Actor may perform the action | Guards and the permission engine | Every mutation path must call them |
| Initial tenant and organization | The server derives them from the guarded context, and the policy refuses a row of another tenant | The policy trusts the tenant the transaction names |
| Update or delete targets | The operation's query uses guarded ids and channel filters, and the policy keeps the statement inside its tenant | Which channels inside a tenant it reaches is the application's to decide |
| Tenant and organization agree | A composite `(tenant_id, organization_id)` foreign key on product and membership tables. A tenant holds one organization, for good: RLS keeps organizations apart only through it, and the release verify refuses a database without the unique key on `organizations.tenant_id`. | Does not authorize the actor |
| A channel reference stays in its tenant | A composite `(tenant_id, <channel>_id)` foreign key on every column that names a channel below the organization: product ancestors, a channel's own ancestors, and the membership, invitation and LTI channel columns. On those four tables a check ties `channel_id` to the id column of its `channel_type`. | Host id arrays and other polymorphic ids (`entity_id`, the `channel_id` of a notification) are not covered. A null id is not checked. |
| Product identity cannot move | A trigger makes `tenant_id` and `organization_id` immutable after insert, keeps a tombstone once it is written, and keeps the bucket and every stored file key of a row that stores files | Does not validate the insert. An ancestor below the organization may change, inside the tenant. |
| Sign-in and machine access keep their meaning | Immutability triggers on the columns that say what a row is, whose it is or what it proves: a tenant's kind, a session's account, an identity's provider and subject, an API key's hash and scopes, the channel of an LTI context or tab. A revocation is written once, and an expiry only moves earlier. | Does not validate the insert. `runtime_role` can still delete a row and insert another. |
| Membership identity, history | Immutability triggers on membership identity columns. A trigger admits only the owner, `admin_role`, to write or truncate `system_roles`, `activities`, `sync_state` and `sync_incidents`, whatever another login's privileges. | `admin_role` can delete activities. |

## Database logins

Requests run as a login that RLS binds. Work that must see every tenant, such as migrations and CDC, runs as the maintenance login, which bypasses it.

| Login | RLS | Used by |
| --- | --- | --- |
| `runtime_role` | Enforced on product and collaborative-document tables | API requests and enabled services |
| `yjs_role` | Enforced on product and collaborative-document tables | The Yjs relay: it writes only its documents, their update log and its rate limits, and reads the rows that authorize an editor |
| `admin_role` | Bypassed as table owner | Migrations, seeds, the nightly retention job, the removal of a due tenant, and CDC replication or sequencing |

A system admin of the app is not `admin_role`: their requests run as `runtime_role` like any other request.

A local database gets the three logins from `pnpm migrate`. A deployed database gets them from the deploy engine, as users of the provider: `admin_role` at the provider's widest level, the other two at its narrowest. Every release then takes back what the owner can and gives each login privileges on its own tables, and it refuses to finish while a login holds more.

The maintenance connection serves no request: `getMaintenanceDb()` throws inside one, and Biome refuses its import in `backend/src` outside the files `biome.jsonc` lists. A visitor read runs under `visitorTenantRead` as `runtime_role`. You can leave the maintenance connection out of an API that runs no migrations, seeds or retention.

## Tenant kinds

A tenant's `kind` says what it is for, and you set in `appConfig.tenantKinds` what each kind takes part in:

- **`live`:** serves customers.
- **`test`:** staff and automated runs, kept out of public counts and behind a filter in system admin lists.
- **`demo`:** a visitor's throwaway, which only `createDemo` makes while `has.demos` is on.

A tenant keeps the kind it was created with: the database refuses a change. Self-serve creation and the seeds make a `live` tenant, and a test run inserts a `test` one.

A demo holds one [anonymous account](./ANONYMOUS_SESSIONS.md), admin of the tenant's organization. Your app fills it with content from an `organization.created` handler that acts when the tenant's kind is `demo`. The account's sign-out deletes the organization, which runs the `organization.deleted` handlers; otherwise the demo expires after `retention.demoTenantDays`. A demo invites no one: an invitation would email third parties.

## Tenant lifecycle

A tenant's status decides whether requests reach it. A tenant is `active`, `suspended` or `deleted`. A tenant that is not active or is past its `expiresAt` serves no one: `tenantGuard` refuses every request to it, its memberships count on no other route, and its SSO and LTI connections take no sign-in, launch or member import. The refusal counts at once in the process that changed the status, and within seconds in any other.

Deleting its organization marks a tenant deleted. A system admin also marks one deleted when a contract ends. The organization then leaves every member's memberships and lists. Their open streams end, so their apps drop it.

A system admin restores a tenant by setting it active again, and gives it an end by setting `expiresAt` to a moment ahead; a demo always keeps one. Once its deleted-tenant period or its expiry passes, the tenant removal sweep deletes the tenant with everything in it.

## Verification

The migrations set the boundary up and assert it, and the tests inspect and attack it:

- Every release gives `runtime_role` and `yjs_role` again, per table, only the privileges their code uses (`runtime-privileges.ts`).
- The release verify (`verify-database.ts`): checks that state and that neither `runtime_role` nor `yjs_role` holds an attribute, membership, object or privilege beyond what the release gives it. Every release runs it after the migrations. It makes `admin_role` the owner of a table that has another, and any other finding fails the release.
- `rls-security.test.ts` and `schema-verification.test.ts`: inspect the migrated catalog, never repair it.
- The read-sweep test (`backend/tests/security/read-sweep.test.ts`), `cross-tenant.test.ts` and `cross-org.test.ts`: attack the boundary.
- `pnpm test:core:runtime`: the `runtime_role` run.
