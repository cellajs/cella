// review status:unreviewed

import type { ChannelIdColumns } from 'shared';
import { appConfig } from 'shared';

/** Id column keys of every channel entity type, e.g. `['organizationId']`. */
export const channelIdColumnKeys: ReadonlyArray<keyof ChannelIdColumns> = appConfig.channelEntityTypes.map(
  (type) => appConfig.entityIdColumnKeys[type],
);
