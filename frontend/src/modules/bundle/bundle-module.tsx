// review:unreviewed

import '~/modules/bundle/query';
import { isSwitchOn } from 'shared';
import { defineFrontendModule } from '~/lib/module';
import { bundlesPageRoute, bundlesToolId } from '~/modules/bundle/bundles-page-route';
import { lazyNamed } from '~/utils/lazy-named';

const BundlesCard = lazyNamed(() => import('~/modules/bundle/on-demand/bundles-card'), 'BundlesCard');

defineFrontendModule({
  name: 'bundles',
  maintainer: 'cella',
  packages: ['frontend', 'backend'],
  description:
    'Exports: the dialog that runs one, as a zip the browser saves or as a stored export the server packs with its files, and the card that lists stored ones.',
  // A notification about a stored export opens the card that lists it
  product: { entityType: 'bundle', pageRoute: bundlesPageRoute },
  tools: isSwitchOn({ product: 'bundle' })
    ? [
        {
          slot: 'organization.settings',
          id: bundlesToolId,
          label: 'c:bundle_other',
          order: 75,
          requires: 'create:bundle',
          preload: BundlesCard.preload,
          render: (organization) => <BundlesCard organization={organization} />,
        },
      ]
    : [],
});
