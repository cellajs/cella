// review:unreviewed

import { hierarchy } from 'shared';
import type { DbContext } from '#/core/context';
import { findMembershipsByUserIds } from '#/modules/memberships/memberships-queries';
import { deleteOrganizationsOp } from '#/modules/organization/operations/delete-organizations';
import { organizationMemberContext } from '#/modules/organization/operations/member-context';
import { findOrganizationByTenant } from '#/modules/organization/organization-queries';
import { loadTenant } from '#/modules/tenants/load-tenant';
import type { UserModel } from '#/modules/user/user-db';

/** Soft-deletes each demo tenant where the user is admin by running the organization delete flow and its handlers. */
export async function endDemosOf(ctx: DbContext, { user }: { user: UserModel }): Promise<void> {
  const adminRole = hierarchy.getMostPrivilegedRole('organization');
  const memberships = await findMembershipsByUserIds(ctx, { userIds: [user.id] });

  for (const { tenantId, channelType, role } of memberships) {
    if (channelType !== 'organization' || role !== adminRole) continue;
    const tenant = await loadTenant(tenantId);
    const organization = tenant?.kind === 'demo' ? await findOrganizationByTenant(ctx, { tenantId }) : undefined;
    if (!tenant || !organization) continue;
    await deleteOrganizationsOp(await organizationMemberContext(ctx, { user, tenant, organization }), [organization.id]);
  }
}
