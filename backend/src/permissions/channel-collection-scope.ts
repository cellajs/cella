import {
  type Access,
  hierarchy as appHierarchy,
  buildPolicyIndex,
  type ChannelEntityType,
  type ChannelIdColumns,
  entityIdColumnKey,
  policyMatrix,
} from 'shared';
import type { MembershipBaseModel } from '#/modules/memberships/helpers/select';
import type { ReadRules } from '#/permissions/collection-scope';

/** What the scope reads of a grant: a membership row and a service account's binding both carry it. */
export type ChannelScopeGrant = Pick<MembershipBaseModel, 'organizationId' | 'channelType' | 'channelId' | 'role'>;

/** A channel row as the draft rule reads it: its publish date and the ancestor ids it carries. */
export type DraftChannelRow = { id: string; publishedAt: string | null } & Partial<ChannelIdColumns>;

/**
 * Whether a channel shows to the caller as far as its draft state goes, for one row and for a list
 * (`listReadableChannels`) alike. A published channel shows. A draft shows to a member of the channel itself and to a
 * caller whose grant on the organization or on a channel above also holds `read` and `update` on the type. The
 * engine's read check stays the caller's.
 * @param access - Who is asking, with its grants and the system-admin bypass: `accessFrom(ctx)`.
 */
export const draftChannelVisibleTo = (
  channelType: ChannelEntityType,
  channel: DraftChannelRow,
  access: Access<ChannelScopeGrant>,
  { policies = policyMatrix, hierarchy = appHierarchy }: ReadRules = {},
): boolean => {
  if (channel.publishedAt !== null) return true;
  if ('visitor' in access) return false;
  if (access.isSystemAdmin) return true;
  if (access.memberships.some((membership) => membership.channelType === channelType && membership.channelId === channel.id)) return true;

  const policyIndex = buildPolicyIndex(policies, channelType);
  return hierarchy.getOrderedAncestors(channelType).some((level) => {
    const ancestorId = (channel as Record<string, unknown>)[entityIdColumnKey(level)];
    return access.memberships.some((membership) => {
      if (membership.channelType !== level || membership.channelId !== ancestorId || membership.organizationId !== channel.organizationId)
        return false;
      const permissions = policyIndex.get(`${level}:${membership.role}`);
      return permissions?.read === 1 && permissions.update === 1;
    });
  });
};
