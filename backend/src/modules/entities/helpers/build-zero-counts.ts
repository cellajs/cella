// review:unreviewed

import type { ChannelEntityType, EntityRole } from 'shared';
import { memberCountPrefix, memberTotalKey } from '#/modules/entities/counter-keys';
import { toChannelCounts } from '#/modules/entities/helpers/channel-counts';

/**
 * The counts of a channel its creator just made, in the shape of `channelIncludedSchema`.
 * @param creatorRole - The role the creator's membership was inserted with: the one member the counts hold.
 */
export const buildZeroCounts = (entityType: ChannelEntityType, creatorRole: EntityRole) =>
  toChannelCounts(entityType, { [`${memberCountPrefix}${creatorRole}`]: 1, [memberTotalKey]: 1 });
