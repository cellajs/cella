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

/** A person's grant to a client, for one tenant's resource. */
interface UserGrantSubject {
  userId: string;
  clientId: string;
  tenantId: string;
}

/**
 * Whether a person's grant still holds: null while it does, else why not. Consent asks before the grant exists, the
 * token endpoint at every code exchange and refresh, and the guards for every access token, so a grant ends as soon as
 * what it rests on does: the user, a membership in the resource's tenant and, per client, an active installation in
 * that tenant (a registered app) or the tenant's consent to unregistered clients (a client whose id is the URL of its
 * metadata document). A service account's token rests on the API key it was minted with (`apiKeyRefusal`).
 */
export async function grantRefusal({ userId, clientId, tenantId }: UserGrantSubject): Promise<UserGrantRefusal | null> {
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

  // Any other id that is not a metadata document URL belonged to a registered app whose row is gone.
  if (!/^https:\/\//i.test(clientId)) return 'app_not_installed';
  return (await allowsUnregisteredClients(tenantId)) ? null : 'unregistered_clients_not_allowed';
}

/** Why a grant in use does not hold: the grant policy's answer, or its connection's end. */
export type UsedGrantRefusal = UserGrantRefusal | 'connection_inactive';

/**
 * The grant policy for a grant in use, asked by the token endpoint and the guards. A grant consented through a
 * connection ends once that connection is disabled or deleted, as the session that consented does.
 * @param connectionId - The connection stamped on the grant; null for a sign-in through none.
 */
export async function usedGrantRefusal(subject: UserGrantSubject, connectionId: string | null): Promise<UsedGrantRefusal | null> {
  if (connectionId && !(await isActiveConnection({ var: { db: baseDb } }, { id: connectionId }))) return 'connection_inactive';
  return grantRefusal(subject);
}

/**
 * The tenant's stored restriction, whatever its status: `tenantGuard` refuses a suspended tenant at use, and a grant
 * deleted over a suspension would stay gone after it is lifted.
 */
async function allowsUnregisteredClients(tenantId: string): Promise<boolean> {
  const tenant = await loadTenant(tenantId);
  return !!tenant && tenant.restrictions.allowUnregisteredClients;
}
