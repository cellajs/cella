// review:unreviewed

import { defineFrontendModule } from '~/lib/module';
import { lazyNamed } from '~/utils/lazy-named';

const IntegrationsCard = lazyNamed(() => import('~/modules/service-accounts/integrations-card'), 'IntegrationsCard');

defineFrontendModule({
  name: 'service-accounts',
  maintainer: 'cella',
  packages: ['frontend', 'backend'],
  description:
    'Service accounts and their API keys, and the Integrations card of organization settings, which lists them beside the installed LTI tools and LTI connections that act as service accounts too.',
  tools: [
    {
      id: 'integrations',
      label: 'c:integrations',
      order: 60,
      // Shown to organization admins: every list in it makes or holds a machine actor.
      requires: 'update',
      slot: 'organization.settings',
      preload: IntegrationsCard.preload,
      render: (organization) => <IntegrationsCard organization={organization} />,
    },
  ],
});
