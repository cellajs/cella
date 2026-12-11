// review status:unreviewed

import { inArray, or, type SQL, sql } from 'drizzle-orm';
import { type Access, type ChannelEntityType, type ChannelIdColumns, checkAccess, peopleToCheck, readGrants } from 'shared';
import type { ActorBinding, DbContext, UserContext } from '#/core/context';
import { AppError } from '#/core/error';
import { membershipsTable } from '#/modules/memberships/memberships-db';
import { usersTable } from '#/modules/user/user-db';
import { type AccessContext, accessFrom } from '#/permissions/access';
import { grantsWhere } from '#/permissions/read-grants';

/** Membership rows the caller may read, in `organizationIds` or else every organization it holds a binding in. */
export const readableMembershipsWhere = (access: Access<ActorBinding>, organizationIds?: string[]): SQL => {
  const actor = 'visitor' in access ? undefined : access;
  const bound = actor?.bindings.map((membership) => membership.organizationId) ?? [];
  const clauses = [...new Set(organizationIds ?? bound)].map((organizationId) =>
    grantsWhere(readGrants(access, 'user', organizationId), membershipsTable, 'user', actor?.actorId),
  );
  return or(...clauses) ?? sql`false`;
};

/** Everyone, or the reader (`userId`) and the people holding a membership row its access may read. */
export type VisibleTo = 'everyone' | { access: Access<ActorBinding>; userId: string };

/** The people the caller sees: everyone for a system admin, whose access reads only its bound organizations. */
export const peopleVisibleTo = (ctx: UserContext): VisibleTo =>
  ctx.var.isSystemAdmin ? 'everyone' : { access: accessFrom(ctx), userId: ctx.var.user.id };

/** The people `visibleTo` names, in one semi-join; no condition for `everyone`. */
export const visibleUsersWhere = (ctx: DbContext, visibleTo: VisibleTo): SQL | undefined => {
  if (visibleTo === 'everyone') return undefined;
  const { access, userId } = visibleTo;
  const readable = ctx.var.db.select({ userId: membershipsTable.userId }).from(membershipsTable).where(readableMembershipsWhere(access));
  return inArray(usersTable.id, sql`(${readable} union select ${userId}::uuid)`);
};

/** Whether the access reads the membership rows of a channel. */
export const readsPeople = (access: Access<ActorBinding>, channelType: ChannelEntityType, channel: { id: string } & Partial<ChannelIdColumns>) =>
  checkAccess(access, 'read', peopleToCheck(channelType, channel)).allowed;

/**
 * Refuses a caller who may not read the channel's membership rows, with a 403 since the caller reads the channel.
 * @throws AppError 403 `forbidden` with `entityType: 'user'`
 */
export const requirePeopleRead = (ctx: AccessContext, channelType: ChannelEntityType, channel: { id: string } & Partial<ChannelIdColumns>) => {
  if (readsPeople(accessFrom(ctx), channelType, channel)) return;
  throw new AppError(403, 'forbidden', 'warn', { entityType: 'user' });
};
