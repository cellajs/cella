// review status:unreviewed

import {
  appConfig,
  type ChannelEntityType,
  type ChannelIdColumns,
  type EntityRole,
  entityIdColumnKey,
  hierarchy,
  menuParentType,
  type OrganizationRole,
} from 'shared';
import type { EntityModel } from '#/tables';

/**
 * The organization role a membership in a channel below the organization brings along.
 * @throws Error when the organization names none, which the hierarchy builder refuses for an app with such a channel.
 */
export const broughtAlongOrganizationRole = (): OrganizationRole => {
  const role = hierarchy.broughtAlongRole;
  if (role === undefined) throw new Error('broughtAlongOrganizationRole: the organization names no broughtAlongRole in the hierarchy config');
  return role;
};

/** The menu parent a channel row names, by `menuParentType` and its id column on the row; null for a row that names none. */
export const menuParentOf = (channel: { entityType: string } & Record<string, unknown>) => {
  const channelType = menuParentType(channel.entityType);
  const channelId = channelType && channel[entityIdColumnKey(channelType)];
  return channelType && typeof channelId === 'string' ? { channelType, channelId } : null;
};

/** The organization membership that a membership in the channel brings along; null for the organization's own. */
export const organizationMembershipBroughtAlong = (channel: {
  entityType: string;
  organizationId?: unknown;
}): { channelId: string; role: OrganizationRole } | null => {
  if (channel.entityType === 'organization' || typeof channel.organizationId !== 'string') return null;
  return { channelId: channel.organizationId, role: broughtAlongOrganizationRole() };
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
  channel.publishedAt === null && !hierarchy.getPrepareRoles(channelType).includes(role);
