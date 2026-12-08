import {
  type Access,
  buildSubject,
  buildSubjectFromEntity,
  type ChannelEntityType,
  checkAccess,
  checkRoleGrant,
  hierarchy,
  type RoleGrant,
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
import { assertReadsPeople, readsPeople } from '#/permissions/visible-people';

/**
 * Refuses a role grant, or the removal of a member, whose role outranks the actor's own on the channel; the rule and
 * its exemptions are `mayGrantRole`'s.
 * @throws AppError 403 `forbidden` with `meta.reason: 'role_exceeds_actor'` and the role.
 */
export const assertRoleGrant = (ctx: AccessContext, grant: RoleGrant): void => {
  if (checkRoleGrant(accessFrom(ctx), grant)) return;
  throw new AppError(403, 'forbidden', 'warn', { entityType: grant.subject.entityType, meta: { reason: 'role_exceeds_actor', role: grant.role } });
};

/**
 * The context with the actor's memberships in the request's organization as stored, for `assertManagesMember` to
 * decide a write from: the request's own list comes from a session cache that trails a change made on another process
 * by up to 10 seconds. Read inside the write's transaction, the actor's rows and those of `userIds`, the members the
 * write changes, stay locked until it ends: a change committed first is seen, and one in flight is waited for. Read
 * outside a transaction, the lock ends with the read.
 */
export const withStoredMemberships = async <V extends Pick<OrgContext['var'], 'db' | 'organizationId' | 'actor'>>(
  ctx: { var: V },
  userIds: string[] = [],
) => {
  const { organizationId, actor } = ctx.var;
  const locked = await lockMembershipsOfUsers(ctx, { userIds: [actor.id, ...userIds], organizationId });
  return { var: { ...ctx.var, actor: { ...actor, bindings: locked.filter(({ userId }) => userId === actor.id) } } };
};

/**
 * A stored role as the grant rule counts it: one the channel no longer declares counts as its least role. Its member can
 * then be removed or given a declared role, and its invitation withdrawn; nobody is given an undeclared role.
 */
export const countedRole = (channelType: ChannelEntityType, storedRole: string): string => {
  const declared: readonly string[] = hierarchy.getRoles(channelType);
  return declared.includes(storedRole) ? storedRole : hierarchy.getLeastPrivilegedRole(channelType);
};

/** What `assertManagesMember` reads: the channel's lookup, the actor's access, preconditions and archived channels. */
export type ManageMembersContext = TenantDbContext & AccessContext & PreconditionContext & ArchiveContext;

/**
 * Refuses an actor who may not manage members at `roles` on a channel: hand one out, change or remove a member who
 * holds one, or withdraw or resend an invitation at one. The checks run in this order: the channel and the action on it
 * (`getValidChannel`), a role the channel does not declare, the read of its people, and a role above the actor's own
 * (`assertRoleGrant`). The role a member holds, or an invitation being withdrawn, comes through `countedRole`. A
 * removal and a withdrawal pass `ignoreArchive`: each removes a row, in an archived channel and below one alike. A
 * write decides it from `withStoredMemberships`.
 * @returns The channel row.
 * @throws AppError 404 `not_found` and 403 `forbidden` from `getValidChannel`, 400 `invalid_role`, 403 `forbidden` from
 * `assertReadsPeople` and `assertRoleGrant`.
 */
export const assertManagesMember = async <T extends ChannelEntityType>(
  ctx: ManageMembersContext,
  { channelId, channelType }: { channelId: string; channelType: T },
  roles: readonly string[],
  action: RoleGrant['action'],
  { ignoreArchive = false }: { ignoreArchive?: boolean } = {},
) => {
  const { entity } = await getValidChannel(ctx, channelId, channelType, action, { ignoreArchive });

  const declared: readonly string[] = hierarchy.getRoles(channelType);
  if (roles.some((role) => !declared.includes(role))) throw new AppError(400, 'invalid_role', 'warn', { entityType: channelType });

  assertReadsPeople(ctx, channelType, entity);
  const subject = buildSubjectFromEntity(channelType, entity);
  for (const role of roles) assertRoleGrant(ctx, { subject, role, action });
  return entity;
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
  return [{ subject, role }, ...along].every((grant) => checkRoleGrant(access, { ...grant, action: 'update' }));
};
