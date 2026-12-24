// review:unreviewed

import { and, eq, isNull } from 'drizzle-orm';
import type { UserGrantRejection } from 'shared/oauth-consent';
import { baseDb } from '#/db/db';
import { isActiveConnection } from '#/modules/connections/connections-queries';
import { membershipsTable } from '#/modules/memberships/memberships-db';
import { oauthClientsTable } from '#/modules/oauth-server/oauth-clients-db';
import { serviceAccountsTable } from '#/modules/service-accounts/service-accounts-db';
import { loadTenant } from '#/modules/tenants/load-tenant';
import { usersTable } from '#/modules/user/user-db';

export type { UserGrantRejection };

interface UserGrantRef {
  userId: string;
  clientId: string;
  organizationId: string;
}

/** Returns why a user grant is invalid, or null if it remains valid. */
export async function grantRejection({ userId, clientId, organizationId }: UserGrantRef): Promise<UserGrantRejection | null> {
  // Query `users` directly; an `actors` row outlives a deleted user.
  const [person] = await baseDb
    .select({ membershipId: membershipsTable.id })
    .from(usersTable)
    .leftJoin(membershipsTable, and(eq(membershipsTable.userId, usersTable.id), eq(membershipsTable.organizationId, organizationId)))
    .where(eq(usersTable.id, userId))
    .limit(1);
  if (!person) return 'unknown_user';
  if (!person.membershipId) return 'not_a_member';

  const [app] = await baseDb
    .select({ installationId: serviceAccountsTable.id })
    .from(oauthClientsTable)
    .leftJoin(
      serviceAccountsTable,
      and(
        eq(serviceAccountsTable.oauthClientId, oauthClientsTable.id),
        eq(serviceAccountsTable.organizationId, organizationId),
        eq(serviceAccountsTable.status, 'active'),
      ),
    )
    // Exclude LTI tool registrations; they do not issue user grants.
    .where(and(eq(oauthClientsTable.id, clientId), isNull(oauthClientsTable.ltiToolConfig)))
    .limit(1);
  if (app) return app.installationId ? null : 'app_not_installed';

  // Non-HTTPS client ids belonged to a deleted registered app.
  if (!/^https:\/\//i.test(clientId)) return 'app_not_installed';
  return (await allowsUnregisteredClients(organizationId)) ? null : 'unregistered_clients_not_allowed';
}

/** Reason an active grant is rejected, including an inactive SSO connection. */
export type UsedGrantRejection = UserGrantRejection | 'connection_inactive';

/**
 * Checks whether an active grant remains valid, rejecting if its SSO connection is inactive.
 * @param connectionId - SSO connection recorded on the grant, or null if not signed in via SSO.
 */
export async function usedGrantRejection(grant: UserGrantRef, connectionId: string | null): Promise<UsedGrantRejection | null> {
  if (connectionId && !(await isActiveConnection({ var: { db: baseDb } }, { id: connectionId }))) return 'connection_inactive';
  return grantRejection(grant);
}

/** Reads `allowUnregisteredClients` regardless of tenant status; `tenantGuard` rejects suspended tenants without revoking grants. */
async function allowsUnregisteredClients(organizationId: string): Promise<boolean> {
  const tenant = await loadTenant(organizationId);
  return !!tenant && tenant.restrictions.allowUnregisteredClients;
}
