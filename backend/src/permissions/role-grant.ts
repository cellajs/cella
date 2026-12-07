import { buildSubjectFromEntity, type ChannelEntityType, checkRoleGrant, hierarchy, type RoleGrant } from 'shared';
import type { UserContext } from '#/core/context';
import { AppError } from '#/core/error';
import { type AccessContext, accessFrom } from '#/permissions/access';
import { getValidChannel } from '#/permissions/get-valid-channel';
import { assertReadsPeople } from '#/permissions/visible-people';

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
 * Refuses an actor who may not manage members at `roles` on a channel: hand one out, change or remove a member who
 * holds one, or withdraw or resend an invitation at one. The checks run in this order: the channel and the action on it
 * (`getValidChannel`), a role the channel does not declare, the read of its people, and a role above the actor's own
 * (`assertRoleGrant`). A withdrawal passes `ignoreArchive`: it removes a row, as a removal does.
 * @returns The channel row.
 * @throws AppError 404 `not_found` and 403 `forbidden` from `getValidChannel`, 400 `invalid_role`, 403 `forbidden` from
 * `assertReadsPeople` and `assertRoleGrant`.
 */
export const assertManagesMember = async <T extends ChannelEntityType>(
  ctx: UserContext,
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
