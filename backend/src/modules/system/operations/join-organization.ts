// review status:unreviewed

import { hierarchy } from 'shared';
import type { UserContext } from '#/core/context';
import { AppError } from '#/core/error';
import { extractPgError } from '#/lib/error';
import { invalidateCache } from '#/middlewares/guard/invalidate-cache';
import { lockMembershipsOfUsers, updateMembershipRole } from '#/modules/memberships/memberships-queries';
import { insertMemberships } from '#/modules/memberships/operations/insert-memberships';
import { hasFreeSeats } from '#/modules/memberships/operations/organization-seats';
import { findOrganizationById } from '#/modules/organization/organization-queries';
import { loadTenant } from '#/modules/tenants/load-tenant';
import { tenantRefusal } from '#/modules/tenants/tenant-serving';
import { log } from '#/utils/logger';

/**
 * Makes the caller a member of the organization at its most privileged role; a lower or brought-along one is raised.
 * @returns The caller's membership, unchanged when it already holds that role directly.
 * @throws AppError 404 `not_found` for an organization that does not exist or whose tenant serves no one.
 * @throws AppError 403 `restrict_by_org` when a new membership finds no free seat in the tenant.
 */
export async function joinOrganizationOp(ctx: { var: Pick<UserContext['var'], 'db' | 'user'> }, organizationId: string) {
  const { db, user } = ctx.var;

  const organization = await findOrganizationById(ctx, { id: organizationId });
  const tenant = organization && (await loadTenant(organization.tenantId));
  if (!organization || !tenant || tenantRefusal(tenant)) throw new AppError(404, 'not_found', 'warn', { entityType: 'organization' });

  const role = hierarchy.getMostPrivilegedRole('organization');

  const join = () =>
    db.transaction(async (tx) => {
      const txCtx = { var: { db: tx } };
      const locked = await lockMembershipsOfUsers(txCtx, { userIds: [user.id], organizationId: organization.id });
      const held = locked.find(({ channelId }) => channelId === organization.id);
      if (held?.role === role && !held.broughtAlong) return held;
      // A brought-along membership would end with the membership below that brought it along.
      if (held) {
        await updateMembershipRole(txCtx, { id: held.id, role, by: user.id });
        return { ...held, role, broughtAlong: false };
      }

      const seats = { tenantId: tenant.id, organizationId: organization.id, quota: tenant.restrictions.quotas.user };
      if (!(await hasFreeSeats(txCtx, seats))) throw new AppError(403, 'restrict_by_org', 'warn', { entityType: 'organization' });
      const [created] = await insertMemberships(txCtx, { items: [{ userId: user.id, role, entity: organization, createdBy: user.id }] });
      return created;
    });

  // A concurrent join inserted the row first: the second run reads it.
  const membership = await join().catch((error: unknown) => {
    if (extractPgError(error)?.code !== '23505') throw error;
    return join();
  });
  invalidateCache.user(user.id);

  log.info('System admin joined organization', { organizationId: organization.id, role });

  return membership;
}
