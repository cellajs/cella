// review:unreviewed

import type { DbContext, OrgContext, UserContext } from '#/core/context';
import { findMembershipsByUserIds } from '#/modules/memberships/memberships-queries';
import { withOrganizationDefaults } from '#/modules/organization/helpers/select';
import type { OrganizationModel } from '#/modules/organization/organization-db';
import type { TenantModel } from '#/modules/tenants/tenants-db';
import type { UserModel } from '#/modules/user/user-db';
import { membershipActorVars } from '#/permissions/access';

interface MemberContextOpts {
  user: UserModel;
  tenant: TenantModel;
  organization: OrganizationModel;
}

/** A user inside an organization, for a write that runs without a request's guards. */
export type OrganizationMemberContext = OrgContext & { var: Pick<UserContext['var'], 'user'> };

/**
 * A user's context inside an organization as the guards build a request's, for a write that runs without one.
 * Reads the user's memberships through `ctx`, so the rows its transaction wrote count. No system-admin bypass, and no
 * archived channel: the archive check refuses none of its writes.
 */
export const organizationMemberContext = async (
  ctx: DbContext,
  { user, tenant, organization }: MemberContextOpts,
): Promise<OrganizationMemberContext> => {
  const bindings = await findMembershipsByUserIds(ctx, { userIds: [user.id] });
  const membership = bindings.find((binding) => binding.organizationId === organization.id && binding.channelType === 'organization') ?? null;
  return {
    var: {
      user,
      ...membershipActorVars(user.id, bindings),
      db: ctx.var.db,
      tenantId: tenant.id,
      tenant,
      organizationId: organization.id,
      organization: { ...withOrganizationDefaults(organization), membership },
      archivedChannelIds: new Set<string>(),
    },
  };
};
