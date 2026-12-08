import {
  type Access,
  buildSubject,
  buildSubjectFromEntity,
  type ChannelEntityType,
  checkAccess,
  checkRoleAssignment,
  hierarchy,
  type RoleAssignment,
} from 'shared';
import type { ActorBinding, OrgContext, TenantDbContext } from '#/core/context';
import { AppError } from '#/core/error';
import type { PreconditionContext } from '#/core/preconditions';
import type { MembershipEntity } from '#/lib/module';
import { channelIdColumnsOf, findMenuParent, membershipsBroughtAlong } from '#/modules/memberships/helpers/membership-helpers';
import { lockMembershipsOfUsers } from '#/modules/memberships/memberships-queries';
import { type AccessContext, accessFrom } from '#/permissions/access';
import type { ArchiveContext } from '#/permissions/archive';
import { getValidChannel } from '#/permissions/get-valid-channel';
import { readsPeople, requirePeopleRead } from '#/permissions/visible-people';

/**
 * Refuses handing out a role, or the removal of a member, whose role outranks the actor's own on the channel; the rule and
 * its exemptions are `mayAssignRole`'s.
 * @throws AppError 403 `forbidden` with `meta.reason: 'role_exceeds_actor'` and the role.
 */
export const requireRoleAssignment = (ctx: AccessContext, assignment: RoleAssignment): void => {
  if (checkRoleAssignment(accessFrom(ctx), assignment)) return;
  throw new AppError(403, 'forbidden', 'warn', {
    entityType: assignment.subject.entityType,
    meta: { reason: 'role_exceeds_actor', role: assignment.role },
  });
};

/**
 * A stored role as the hand-out rule counts it: one the channel no longer declares counts as its least role. Its member can
 * then be removed or given a declared role, and its invitation withdrawn; nobody is given an undeclared role.
 */
export const countedRole = (channelType: ChannelEntityType, storedRole: string): string => {
  const declared: readonly string[] = hierarchy.getRoles(channelType);
  return declared.includes(storedRole) ? storedRole : hierarchy.getLeastPrivilegedRole(channelType);
};

/** What `requireMemberManagement` reads: the channel's lookup, the actor and its organization, preconditions and archived channels. */
export type ManageMembersContext = TenantDbContext &
  AccessContext &
  PreconditionContext &
  ArchiveContext & { var: Pick<OrgContext['var'], 'organizationId' | 'actor'> };

/**
 * Refuses an actor who may not manage members at `roles` on a channel: hand one out, change or remove a member who
 * holds one, or withdraw or resend an invitation at one. The checks run in this order: the channel and the action on it
 * (`getValidChannel`), a role the channel does not declare, the read of its people, and a role above the actor's own
 * (`requireRoleAssignment`). The role a member holds, or an invitation being withdrawn, comes through `countedRole`. A
 * removal and a withdrawal pass `ignoreArchive`: each removes a row, in an archived channel and below one alike.
 *
 * It decides from the actor's memberships in the organization as stored: the request's own list comes from a session
 * cache that trails a change made on another process by up to 10 seconds. Read inside the write's transaction, the
 * actor's rows and those of `userIds`, the members the write changes, stay locked until it ends: a change committed
 * first is seen, and one in flight is waited for. Read outside a transaction, the lock ends with the read.
 * @returns The channel row, and the context with the stored memberships it decided from.
 * @throws AppError 404 `not_found` and 403 `forbidden` from `getValidChannel`, 400 `invalid_role`, 403 `forbidden` from
 * `requirePeopleRead` and `requireRoleAssignment`.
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
  const subject = buildSubjectFromEntity(channelType, entity);
  for (const role of roles) requireRoleAssignment(stored, { subject, role, action });
  return { entity, stored };
};

/**
 * Whether the access may invite at `role` into a channel: update it, read its people, and hand out the role and each
 * role above the channel that its accept brings along. The send asks it of the inviter, and the accept asks it again
 * of the invitation's sender.
 */
export const mayInvite = (access: Access<ActorBinding>, channelType: ChannelEntityType, entity: MembershipEntity, role: string): boolean => {
  const subject = buildSubjectFromEntity(channelType, entity);
  if (!checkAccess(access, 'update', subject).allowed || !readsPeople(access, channelType, entity)) return false;
  const along = membershipsBroughtAlong(entity, role, findMenuParent(channelType)).map((membership) => ({
    subject: buildSubject(membership.channelType, channelIdColumnsOf(entity), { id: membership.channelId }),
    role: membership.role,
  }));
  return [{ subject, role }, ...along].every((assignment) => checkRoleAssignment(access, { ...assignment, action: 'update' }));
};
