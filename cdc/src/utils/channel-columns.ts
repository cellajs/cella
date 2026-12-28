// review:unreviewed

import type { ChannelIdColumns } from 'shared';
import { entityIdColumnKey, hierarchy } from 'shared';

/** Id column keys of every channel entity type, e.g. `['organizationId']`. */
export const channelIdColumnKeys: ReadonlyArray<keyof ChannelIdColumns> = hierarchy.channelTypes.map((type) => entityIdColumnKey(type));
