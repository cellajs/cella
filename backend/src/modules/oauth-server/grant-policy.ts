// review status:unreviewed

import { and, eq, isNull } from 'drizzle-orm';
import type { UserGrantRefusal } from 'shared/oauth-consent';
import { baseDb } from '#/db/db';
import { isActiveConnection } from '#/modules/connections/connections-queries';
import { membershipsTable } from '#/modules/memberships/memberships-db';
import { oauthClientsTable } from '#/modules/oauth-server/oauth-clients-db';
import { serviceAccountsTable } from '#/modules/service-accounts/service-accounts-db';
import { loadTenant } from '#/modules/tenants/load-tenant';
import { usersTable } from '#/modules/user/user-db';

export type { UserGrantRefusal };

interface UserGrantRef {
  userId: string;
  clientId: string;
  tenantId: string;
}

/** Why a person's grant does not hold, or null while it does: the token endpoint and the guards ask at every use. */
export async function grantRefusal({ userId, clientId, tenantId }: UserGrantRef): Promise<UserGrantRefusal | null> {
  // The users row, not the actors row: an actor outlives its user.
  const [person] = await baseDb
    .select({ membershipId: membershipsTable.id })
    .from(usersTable)
    .leftJoin(membershipsTable, and(eq(membershipsTable.userId, usersTable.id), eq(membershipsTable.tenantId, tenantId)))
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
        eq(serviceAccountsTable.tenantId, tenantId),
        eq(serviceAccountsTable.status, 'active'),
      ),
    )
    // An LTI tool's registration grants a person nothing: it reaches the app only through a launch.
    .where(and(eq(oauthClientsTable.id, clientId), isNull(oauthClientsTable.ltiToolConfig)))
    .limit(1);
  if (app) return app.installationId ? null : 'app_not_installed';

  // An id that is no metadata document URL belonged to a registered app whose row is gone.
  if (!/^https:\/\//i.test(clientId)) return 'app_not_installed';
  return (await allowsUnregisteredClients(tenantId)) ? null : 'unregistered_clients_not_allowed';
}

/** Why a grant in use does not hold: the grant policy's answer, or its connection's end. */
export type UsedGrantRefusal = UserGrantRefusal | 'connection_inactive';

/**
 * `grantRefusal` for a grant in use, which also ends once its connection is disabled or deleted.
 * @param connectionId - The connection stamped on the grant; null for a sign-in through none.
 */
export async function usedGrantRefusal(grant: UserGrantRef, connectionId: string | null): Promise<UsedGrantRefusal | null> {
  if (connectionId && !(await isActiveConnection({ var: { db: baseDb } }, { id: connectionId }))) return 'connection_inactive';
  return grantRefusal(grant);
}

/**
 * Reads the stored restriction whatever the tenant's status: `tenantGuard` refuses a suspended tenant at use.
 * A grant deleted for a suspension would never come back.
 */
async function allowsUnregisteredClients(tenantId: string): Promise<boolean> {
  const tenant = await loadTenant(tenantId);
  return !!tenant && tenant.restrictions.allowUnregisteredClients;
}
