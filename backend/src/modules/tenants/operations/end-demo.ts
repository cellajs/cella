// review:unreviewed

import { hierarchy } from 'shared';
import type { DbContext } from '#/core/context';
import { findMembershipsByUserIds } from '#/modules/memberships/memberships-queries';
import { deleteOrganizationOp } from '#/modules/organization/operations/delete-organization';
import { organizationMemberContext } from '#/modules/organization/operations/member-context';
import { findOrganizationById } from '#/modules/organization/organization-queries';
import { loadTenant } from '#/modules/tenants/load-tenant';
import type { UserModel } from '#/modules/user/user-db';

/** Soft-deletes each demo tenant where the user is admin by running the organization delete flow and its handlers. */
export async function endDemosOf(ctx: DbContext, { user }: { user: UserModel }): Promise<void> {
  const adminRole = hierarchy.getMostPrivilegedRole('organization');
  const memberships = await findMembershipsByUserIds(ctx, { userIds: [user.id] });

  for (const { organizationId, channelType, role } of memberships) {
    if (channelType !== 'organization' || role !== adminRole) continue;
    const tenant = await loadTenant(organizationId);
    const organization = tenant?.kind === 'demo' ? await findOrganizationById(ctx, { id: organizationId }) : undefined;
    if (!tenant || !organization) continue;
    await deleteOrganizationOp(await organizationMemberContext(ctx, { user, tenant, organization }));
  }
}
