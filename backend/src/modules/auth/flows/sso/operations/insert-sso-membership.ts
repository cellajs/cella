// review:unreviewed

import { eq } from 'drizzle-orm';
import { hierarchy } from 'shared';
import type { DbContext } from '#/core/context';
import type { SsoSignInFacts } from '#/modules/auth/flows/sso/operations/complete-sso-sign-in';
import { insertMemberships } from '#/modules/memberships/operations/insert-memberships';
import { hasFreeSeats } from '#/modules/memberships/operations/organization-seats';
import type { OrganizationModel } from '#/modules/organization/organization-db';
import { tenantsTable } from '#/modules/tenants/tenants-db';
import { findTenant } from '#/modules/tenants/tenants-queries';
import { log } from '#/utils/logger';

interface InsertSsoMembershipOpts extends Pick<SsoSignInFacts, 'connection'> {
  userId: string;
  /** The connection's organization. */
  organization: OrganizationModel;
}

/**
 * Inserts an SSO sign-in's membership in the connection's organization, at its least role; without a free seat the user gets none.
 * @throws Error when the organization's tenant is missing.
 */
export const insertSsoMembership = async (ctx: DbContext, { userId, organization, connection }: InsertSsoMembershipOpts) => {
  const organizationId = organization.id;
  const tenant = await findTenant(ctx, { where: eq(tenantsTable.id, organizationId) });
  if (!tenant) throw new Error(`[sso] Organization ${organizationId} has no tenant, whose id it shares`);
  if (!(await hasFreeSeats(ctx, { organizationId, quota: tenant.restrictions.quotas.user }))) {
    log.warn('SSO sign-in created no membership: the member limit leaves no seat', { userId, organizationId, connectionId: connection.id });
    return;
  }

  const role = hierarchy.getLeastPrivilegedRole('organization');
  await insertMemberships(ctx, { items: [{ userId, role, entity: organization, createdBy: userId }] });
};
