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

type InsertSsoMembershipOpts = Pick<SsoSignInFacts, 'federation' | 'connection' | 'claims'> & {
  userId: string;
  /** The organization of the connection's tenant. */
  organization: OrganizationModel;
};

/**
 * The membership an institution sign-in grants in its tenant's organization, with the role `roleFromClaims` gives for
 * every verified claim of the sign-in, lowered by `capFederationRole`, when the tenant's member limit leaves a seat
 * (`hasFreeSeats`). Without one the user signs in with no membership. The caller decides whether the user gets one, in
 * its own transaction.
 */
export const insertSsoMembership = async (ctx: DbContext, { userId, organization, federation, connection, claims }: InsertSsoMembershipOpts) => {
  const { tenantId } = organization;
  const tenant = await findTenant(ctx, { where: eq(tenantsTable.id, tenantId) });
  const quota = tenant?.restrictions.quotas.user ?? 0;
  if (!(await hasFreeSeats(ctx, { tenantId, organizationId: organization.id, quota }))) {
    log.warn('SSO sign-in granted no membership: the member limit leaves no seat', { userId, tenantId, connectionId: connection.id });
    return;
  }

  // Typed: an app's mapping that answers a role of another channel type fails the typecheck.
  const asked: OrganizationRole = roleFromClaims({ federation: federation.key, connection, claims });
  await insertMemberships(ctx, { items: [{ userId, role: capFederationRole('organization', asked), entity: organization, createdBy: userId }] });
};
