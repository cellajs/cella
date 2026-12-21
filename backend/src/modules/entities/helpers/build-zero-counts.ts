// review:unreviewed

import { type ChannelEntityType, type EntityRole, hierarchy, isProduct, recordFromKeys, roles } from 'shared';

/** Returns zero-initialized channel counts matching `channelIncludedSchema`. */
export const zeroChannelCounts = (entityType: ChannelEntityType) => {
  const descendants = hierarchy.getOrderedDescendants(entityType);
  return {
    membership: { ...recordFromKeys(roles.all, () => 0), pending: 0, total: 0 },
    entities: recordFromKeys(descendants, () => 0),
    entitiesSelf: recordFromKeys(descendants, () => 0),
    activity: recordFromKeys(
      descendants.filter((descendant) => isProduct(descendant)),
      (): { created: number | null; updated: number | null } => ({ created: null, updated: null }),
    ),
  };
};

/**
 * Returns initial channel counts for a newly created channel with its creator counted.
 * @param creatorRole - Role assigned to the creator's membership.
 */
export const buildZeroCounts = (entityType: ChannelEntityType, creatorRole: EntityRole) => {
  const counts = zeroChannelCounts(entityType);
  return { ...counts, membership: { ...counts.membership, [creatorRole]: 1, total: 1 } };
};
