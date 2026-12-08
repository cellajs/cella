import {
  appConfig,
  hierarchy as appHierarchy,
  type ChannelEntityType,
  type ChannelIdColumns,
  type EntityHierarchy,
  type EntityRole,
  menuSections,
  type OrganizationRole,
  resolveHierarchy,
} from 'shared';
import type { MembershipEntity } from '#/lib/module';

/** The invited role when `carryRole` is set and the channel type has it, else the type's least-privileged role. */
export const resolveAssociatedMembershipRole = (
  channelType: string,
  invitedRole: string,
  carryRole = false,
  hierarchy: EntityHierarchy = appHierarchy,
): EntityRole => {
  const { hierarchy: resolved } = resolveHierarchy({ hierarchy });
  const carried = carryRole ? resolved.getRoles(channelType).find((role) => role === invitedRole) : undefined;
  return carried ?? resolved.getLeastPrivilegedRole(channelType);
};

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
        'explicit escalation is required to auto-create the organization membership row.',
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

interface MenuParent<C extends string = ChannelEntityType> {
  channelType: C;
  carryRole: boolean;
}

/** The menu parent of a channel listed as a subentity in `menuStructure`; null for any other channel. */
export const findMenuParent = (channelType: string): MenuParent | null => {
  const relation = menuSections.find((section) => section.subentityType === channelType);
  if (!relation) return null;
  return { channelType: relation.entityType, carryRole: relation.carryRole === true };
};

interface BroughtAlong<C extends string> {
  channelType: C | 'organization';
  channelId: string;
  role: EntityRole;
}

/** The organization and menu parent memberships that a membership in the channel at `role` brings along. */
export const membershipsBroughtAlong = <C extends string = ChannelEntityType>(
  channel: { entityType: string; organizationId?: unknown } & Record<string, unknown>,
  role: string,
  menuParent: MenuParent<C> | null,
  hierarchy: EntityHierarchy = appHierarchy,
): BroughtAlong<C>[] => {
  const along: BroughtAlong<C>[] = [];
  if (channel.entityType !== 'organization' && typeof channel.organizationId === 'string') {
    const organizationRole = resolveOrganizationMembershipRole(channel.entityType, role, hierarchy);
    along.push({ channelType: 'organization', channelId: channel.organizationId, role: organizationRole });
  }
  const parentId = menuParent && channel[hierarchy.idColumnKeys[menuParent.channelType]];
  if (menuParent && typeof parentId === 'string') {
    const parentRole = resolveAssociatedMembershipRole(menuParent.channelType, role, menuParent.carryRole, hierarchy);
    along.push({ channelType: menuParent.channelType, channelId: parentId, role: parentRole });
  }
  return along;
};

/**
 * The entity's channel id columns for a membership: its own id plus its ancestors', null for an empty ancestor level.
 * @throws Error for a row below the organization without `organizationId`: every channel table requires it.
 */
export const channelIdColumnsOf = (entity: MembershipEntity): { organizationId: string } & Partial<ChannelIdColumns> => {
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

/** Whether a new invitation starts `held` until the channel's publish, its mail unsent and its invitee kept out. */
export const isHeldInvitation = (channelType: ChannelEntityType, channel: { publishedAt: string | null }, role: EntityRole) =>
  channel.publishedAt === null && !appHierarchy.getPrepareRoles(channelType).includes(role);
