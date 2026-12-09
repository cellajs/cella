import {
  type Access,
  type ChannelEntityType,
  checkAccess,
  checkRoleAssignment,
  hierarchy,
  type RoleAssignment,
  rowToCheck,
  rowToCheckFrom,
} from 'shared';
import type { ActorBinding, OrgContext, TenantDbContext } from '#/core/context';
import { AppError } from '#/core/error';
import type { PreconditionContext } from '#/core/preconditions';
import type { MembershipChannel } from '#/lib/module';
import { channelIdColumnsOf, findMenuParent, membershipsBroughtAlong } from '#/modules/memberships/helpers/membership-helpers';
import { lockMembershipsOfUsers } from '#/modules/memberships/memberships-queries';
import { type AccessContext, accessFrom } from '#/permissions/access';
import type { ArchiveContext } from '#/permissions/archive';
import { getValidChannel } from '#/permissions/get-valid-channel';
import { readsPeople, requirePeopleRead } from '#/permissions/visible-people';

/**
 * Refuses assigning a role that outranks the actor's own, or removing its holder; `mayAssignRole` holds the exemptions.
 * @throws AppError 403 `forbidden` with `meta.reason: 'role_exceeds_actor'` and the role.
 */
export const requireRoleAssignment = (ctx: AccessContext, assignment: RoleAssignment): void => {
  if (checkRoleAssignment(accessFrom(ctx), assignment)) return;
  throw new AppError(403, 'forbidden', 'warn', {
    entityType: assignment.channel.entityType,
    meta: { reason: 'role_exceeds_actor', role: assignment.role },
  });
};

/** Maps a stored role the channel no longer declares to its least privileged role: its member stays removable. */
export const countedRole = (channelType: ChannelEntityType, storedRole: string): string => {
  const declared: readonly string[] = hierarchy.getRoles(channelType);
  return declared.includes(storedRole) ? storedRole : hierarchy.getLeastPrivilegedRole(channelType);
};

/** The context `requireMemberManagement` reads. */
export type ManageMembersContext = TenantDbContext &
  AccessContext &
  PreconditionContext &
  ArchiveContext & { var: Pick<OrgContext['var'], 'organizationId' | 'actor'> };

/**
 * Refuses an actor who may not manage members at `roles` on a channel.
 * Decides from stored memberships, which the session cache trails by up to 10s.
 * Read inside the write's transaction, the rows of the actor and of `userIds` stay locked until it ends.
 * @returns The channel row, and the context with the stored memberships it decided from.
 * @throws AppError 404 `not_found` and 403 `forbidden` from `getValidChannel`.
 * @throws AppError 400 `invalid_role` for a role the channel does not declare.
 * @throws AppError 403 `forbidden` from `requirePeopleRead` and `requireRoleAssignment`.
 */
export const requireMemberManagement = async <T extends ChannelEntityType>(
  ctx: ManageMembersContext,
  { channelId, channelType }: { channelId: string; channelType: T },
  roles: readonly string[],
  action: RoleAssignment['action'],
  { ignoreArchive = false, userIds = [] }: { ignoreArchive?: boolean; userIds?: string[] } = {},
) => {
  const { organizationId, actor } = ctx.var;
  const locked = await lockMembershipsOfUsers(ctx, { userIds: [actor.id, ...userIds], organizationId });
  const stored = { var: { ...ctx.var, actor: { ...actor, bindings: locked.filter(({ userId }) => userId === actor.id) } } };
  const { entity } = await getValidChannel(stored, channelId, channelType, action, { ignoreArchive });

  const declared: readonly string[] = hierarchy.getRoles(channelType);
  if (roles.some((role) => !declared.includes(role))) throw new AppError(400, 'invalid_role', 'warn', { entityType: channelType });

  requirePeopleRead(stored, channelType, entity);
  const row = rowToCheck(channelType, entity);
  for (const role of roles) requireRoleAssignment(stored, { channel: row, role, action });
  return { entity, stored };
};

/**
 * Whether `access` may update the channel, read its people and assign `role` and every role an accept brings along.
 * The send asks it of the inviter, and the accept asks it again of the invitation's sender.
 */
export const mayInvite = (access: Access<ActorBinding>, channelType: ChannelEntityType, entity: MembershipChannel, role: string): boolean => {
  const row = rowToCheck(channelType, entity);
  if (!checkAccess(access, 'update', row).allowed || !readsPeople(access, channelType, entity)) return false;
  const along = membershipsBroughtAlong(entity, role, findMenuParent(channelType)).map((membership) => ({
    channel: rowToCheckFrom(membership.channelType, channelIdColumnsOf(entity), { id: membership.channelId }),
    role: membership.role,
  }));
  return [{ channel: row, role }, ...along].every((assignment) => checkRoleAssignment(access, { ...assignment, action: 'update' }));
};
