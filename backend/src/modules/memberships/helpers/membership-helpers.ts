// review status:unreviewed

import {
  appConfig,
  hierarchy as appHierarchy,
  type ChannelEntityType,
  type ChannelIdColumns,
  type EntityHierarchy,
  type EntityRole,
  entityIdColumnKey,
  menuParentType,
  type OrganizationRole,
  resolveHierarchy,
} from 'shared';
import type { EntityModel } from '#/tables';

/** Organization role the source channel's `organizationRoles` names; config validation makes a missing entry a bug. */
export const resolveOrganizationMembershipRole = (
  sourceChannelType: string,
  invitedRole: string,
  hierarchy: EntityHierarchy = appHierarchy,
): OrganizationRole => {
  const explicit = resolveHierarchy({ hierarchy }).hierarchy.getOrganizationRole(sourceChannelType, invitedRole);
  if (explicit === undefined) {
    throw new Error(
      `insertMemberships: channel "${sourceChannelType}" declares no organizationRoles mapping for role "${invitedRole}"; ` +
        'every role must name the organization role it brings along.',
    );
  }
  return explicit;
};

/** Organization roles a membership below the organization can bring along, from every channel's `organizationRoles`. */
export const broughtAlongOrganizationRoles = (hierarchy: EntityHierarchy = appHierarchy): ReadonlySet<string> =>
  new Set(
    hierarchy.channelTypes.flatMap((channelType) =>
      hierarchy.getRoles(channelType).flatMap((role) => hierarchy.getOrganizationRole(channelType, role) ?? []),
    ),
  );

/** The menu parent a channel row names, by `menuParentType` and its id column on the row; null for a row that names none. */
export const menuParentOf = (channel: { entityType: string } & Record<string, unknown>) => {
  const channelType = menuParentType(channel.entityType);
  const channelId = channelType && channel[entityIdColumnKey(channelType)];
  return channelType && typeof channelId === 'string' ? { channelType, channelId } : null;
};

/** The organization membership that a membership in the channel at `role` brings along; null for the organization's own. */
export const organizationMembershipBroughtAlong = (
  channel: { entityType: string; organizationId?: unknown },
  role: string,
  hierarchy: EntityHierarchy = appHierarchy,
): { channelId: string; role: OrganizationRole } | null => {
  if (channel.entityType === 'organization' || typeof channel.organizationId !== 'string') return null;
  return { channelId: channel.organizationId, role: resolveOrganizationMembershipRole(channel.entityType, role, hierarchy) };
};

/** The channel a membership is being inserted for. */
export type MembershipChannel = EntityModel<ChannelEntityType> & { [key: string]: unknown; tenantId: string };

/**
 * The entity's channel id columns for a membership: its own id plus its ancestors', null for an empty ancestor level.
 * @throws Error for a row below the organization without `organizationId`: every channel table requires it.
 */
export const channelIdColumnsOf = (entity: MembershipChannel): { organizationId: string } & Partial<ChannelIdColumns> => {
  const columns: Partial<ChannelIdColumns> = {};
  for (const channelType of appConfig.channelEntityTypes) {
    const key = appConfig.entityIdColumnKeys[channelType];
    const value = entity.entityType === channelType ? entity.id : entity[key];
    if (typeof value === 'string' || value === null) columns[key] = value;
  }
  const { organizationId } = columns;
  if (!organizationId) throw new Error(`channelIdColumnsOf: ${entity.entityType} ${entity.id} carries no organizationId`);
  return { ...columns, organizationId };
};

/** Whether a new invitation starts `held` until the channel's publish, its email unsent and its invitee kept out. */
export const isHeldInvitation = (channelType: ChannelEntityType, channel: { publishedAt: string | null }, role: EntityRole) =>
  channel.publishedAt === null && !appHierarchy.getPrepareRoles(channelType).includes(role);
