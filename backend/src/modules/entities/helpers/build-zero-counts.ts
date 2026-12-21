// review:unreviewed

import type { ChannelEntityType, EntityRole } from 'shared';
import { memberCountPrefix, memberTotalKey } from '#/modules/entities/counter-keys';
import { toChannelCounts } from '#/modules/entities/helpers/channel-counts';

/**
 * Returns initial channel counts for a newly created channel with its creator counted.
 * @param creatorRole - Role assigned to the creator's membership.
 */
export const buildZeroCounts = (entityType: ChannelEntityType, creatorRole: EntityRole) =>
  toChannelCounts(entityType, { [`${memberCountPrefix}${creatorRole}`]: 1, [memberTotalKey]: 1 });
