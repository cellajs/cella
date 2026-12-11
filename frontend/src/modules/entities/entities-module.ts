// review status:unreviewed

import { defineFrontendModule } from '~/lib/module';
import { handleChannelUpdated } from '~/modules/entities/channel-updated';
import { handleChannelDeleted } from '~/query/sync/channel-deleted';

defineFrontendModule({
  name: 'entities',
  maintainer: 'cella',
  packages: ['frontend', 'backend'],
  description: 'UI shared across channel types, such as entity grids, tiles and settings pages.',
  signals: { 'channel.deleted': handleChannelDeleted, 'channel.updated': handleChannelUpdated },
});
