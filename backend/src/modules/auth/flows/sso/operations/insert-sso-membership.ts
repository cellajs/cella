// review:unreviewed

import { eq } from 'drizzle-orm';
import type { OrganizationRole } from 'shared';
import type { DbContext } from '#/core/context';
import type { SsoSignInFacts } from '#/modules/auth/flows/sso/operations/complete-sso-sign-in';
import { roleFromClaims } from '#/modules/auth/flows/sso/role-from-claims.app';
import { insertMemberships } from '#/modules/memberships/operations/insert-memberships';
import { hasFreeSeats } from '#/modules/memberships/operations/organization-seats';
import type { OrganizationModel } from '#/modules/organization/organization-db';
import { tenantsTable } from '#/modules/tenants/tenants-db';
import { findTenant } from '#/modules/tenants/tenants-queries';
import { capFederationRole } from '#/permissions/federation-roles';
import { log } from '#/utils/logger';

interface InsertSsoMembershipOpts extends Pick<SsoSignInFacts, 'federation' | 'connection' | 'claims'> {
  userId: string;
  /** The organization of the connection's tenant. */
  organization: OrganizationModel;
}

/** Inserts an SSO sign-in's membership in the tenant's organization; without a free seat the user gets none. */
export const insertSsoMembership = async (ctx: DbContext, { userId, organization, federation, connection, claims }: InsertSsoMembershipOpts) => {
  const { tenantId } = organization;
  const tenant = await findTenant(ctx, { where: eq(tenantsTable.id, tenantId) });
  const quota = tenant?.restrictions.quotas.user ?? 0;
  if (!(await hasFreeSeats(ctx, { tenantId, organizationId: organization.id, quota }))) {
    log.warn('SSO sign-in created no membership: the member limit leaves no seat', { userId, tenantId, connectionId: connection.id });
    return;
  }

  // Typed: an app's mapping that answers a role of another channel type fails the typecheck.
  const asked: OrganizationRole = roleFromClaims({ federation: federation.key, connection, claims });
  await insertMemberships(ctx, { items: [{ userId, role: capFederationRole('organization', asked), entity: organization, createdBy: userId }] });
};
