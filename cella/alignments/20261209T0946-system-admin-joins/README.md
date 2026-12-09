---
breaking: true
clientCacheBump: false
caughtBy: nothing
grep: isSystemAdmin, withoutSystemAdmin, asMember, everyRow, findSystemPowerHolders, systemPowerWhere, createSystemAdminUser, /system/organizations
---

# A system admin acts in a tenant only as a member, after a join

The system role no longer reaches a tenant's content: a system admin joins an organization from the tenants table and
is its admin until they leave. App code that gives a system admin access inside a tenant drops that branch:
`ctx.var.isSystemAdmin` in a tenant route, `isSystemAdmin` in an `Access` or passed to `userAccess`,
`withoutSystemAdmin`, `useCan({ asMember })`, `findSystemPowerHolders`, `systemPowerWhere` and `ChannelReadGrants.everyRow`.
The system organizations table and its route `/system/organizations` go, and the four connection operations take the
tenant id.

## What & why

The permission engine, `tenantGuard`, `orgGuard`, `tenantRead` with an `organizationId`, the read class, the stream,
notifications, quotas, role assignment, invitations and organization uploads no longer name the system role, and
`ActorContext` no longer carries `isSystemAdmin`. Without a membership, a system admin gets 403 from an organization
route. The join is a system write that gives the organization's most privileged role. One rule branched in about 50
files, and two helpers existed only to switch it off.

## Blast radius

Every app whose system admins work inside organizations, its own code with a system-admin branch in a tenant, and its
tests that act as a system admin there. The users table, tenants, SSO connections, requests and the newsletter keep
working without a membership. No database change, lens or `clientCacheVersion` bump.

## Run

No script: manual.

## Manual steps

1. Before the deploy, each system admin who works in an organization they are no member of adds themselves in the system organizations table's "Your role" column, which the upgrade removes; after it, the Join button in the tenants table does this.
2. Delete each backend branch that gives a system admin access inside a tenant: a read of `ctx.var.isSystemAdmin` in a tenant route or query, `isSystemAdmin` in an `Access`, `withoutSystemAdmin(access)` (pass `accessFrom(ctx)`), `ChannelReadGrants.everyRow`. In raak: `collection-scope.ts`, `channel-collection-scope.ts`, `project-queries.ts`, `get-projects.ts`, `workspace-queries.ts`, `get-workspaces.ts`.
3. An app job, email or push that read `findSystemPowerHolders` or `systemPowerWhere` to reach a system admin outside their memberships reads the memberships alone.
4. `useCan({ asMember: true })` becomes `useCan()`, and `userAccess` takes no `isSystemAdmin`. In raak: `task-update-form.tsx`, `label-description-form.tsx`.
5. Columns the app added to the system organizations table move to the tenants table (`frontend/src/modules/tenants/table/`): `OrganizationRow`, `organizationsRouteSearchParamsSchema`, `fetchOrganizationsForExport`, `openUpdateOrganizationSheet` and the organization list's `kind` filter are gone. A "Your role" column on an app's own channel table (`useChangeEntityRoleMutation`) adds the caller only where they are a member of the organization.
6. An app that keeps its own `cella/screenshots.ts` or `cella/a11y.ts` points its `/system/organizations` entries at `/system/tenants`.
7. App calls of `getConnectionsOp`, `createConnectionOp`, `updateConnectionOp` and `deleteConnectionOp` pass the tenant id from the route's path.
8. An app test that acts as a system admin inside an organization gives that actor a membership there, or acts as `createOrganizationAdminUser`.
9. A person sets the `access-change` label on the upgrade PR.

## Verify

```sh
pnpm check
pnpm test
```

Signed in as a system admin with no membership of an organization, its page shows the refusal page and its API routes
answer 403; Join in the tenants table asks for the step-up and opens it, and leaving closes it again. The users and
tenants tables and a tenant's SSO connections open without a membership. A grep of `isSystemAdmin` over the app's own
files finds no read inside a tenant route.
