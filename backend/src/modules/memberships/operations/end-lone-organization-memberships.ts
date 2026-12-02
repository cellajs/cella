import { hierarchy as appHierarchy, type EntityHierarchy } from 'shared';
import { baseDb } from '#/db/db';
import { invalidateCache } from '#/middlewares/guard/invalidate-cache';
import { broughtAlongOrganizationRoles } from '#/modules/memberships/helpers/membership-helpers';
import { deleteLoneOrganizationMembership, findMembershipsByUserIdsAndChannel } from '#/modules/memberships/memberships-queries';
import { log } from '#/utils/logger';

const dbCtx = { var: { db: baseDb } };

/**
 * Ends the organization membership of each user at a role a membership below the organization brings along, other than
 * the organization's most privileged, when they hold no other membership in it. Run after the commit that ended their
 * membership below: safe to repeat.
 * @returns The ids of the organization memberships that ended.
 */
export const endLoneOrganizationMemberships = async (
  { organizationId, userIds }: { organizationId: string; userIds: string[] },
  hierarchy: EntityHierarchy = appHierarchy,
) => {
  // An app may bring its admin role along, and the organization's own admins hold it too
  const mostPrivileged = hierarchy.getMostPrivilegedRole('organization');
  const endable = [...broughtAlongOrganizationRoles(hierarchy)].filter((role) => role !== mostPrivileged);
  if (endable.length === 0 || userIds.length === 0) return [];
  const seats = await findMembershipsByUserIdsAndChannel(dbCtx, { userIds, channelId: organizationId });

  const ended: string[] = [];
  for (const seat of seats) {
    if (!endable.includes(seat.role)) continue;
    if (!(await deleteLoneOrganizationMembership(dbCtx, { id: seat.id, role: seat.role }))) continue;
    ended.push(seat.id);
    invalidateCache.user(seat.userId);
  }
  if (ended.length) log.info('Lone organization memberships ended', { organizationId, count: ended.length });
  return ended;
};
