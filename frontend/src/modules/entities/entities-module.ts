import { defineFrontendModule } from '~/lib/module';
import { handleChannelDeleted } from '~/query/realtime/channel-deleted';
import { handleChannelUpdated } from '~/query/realtime/channel-updated';

defineFrontendModule({
  name: 'entities',
  maintainer: 'cella',
  packages: ['frontend', 'backend'],
  description: 'UI shared across channel types, such as entity grids, tiles and settings pages.',
  signals: { 'channel.deleted': handleChannelDeleted, 'channel.updated': handleChannelUpdated },
});
