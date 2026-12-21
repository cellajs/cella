// review:unreviewed

import { defineFrontendModule } from '~/lib/module';
import { subscribeUnseenSync } from '~/modules/seen/unseen-sync';
import '~/modules/seen/seen-store';

defineFrontendModule({
  name: 'seen',
  maintainer: 'cella',
  packages: ['frontend', 'backend'],
  description: 'UI for tracking entity view counts and marking entities as seen.',
});

// Registered with the module so badge deltas from synced rows start before the first stream change.
subscribeUnseenSync();
