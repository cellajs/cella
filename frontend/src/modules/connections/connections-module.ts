// review status:unreviewed

import { defineFrontendModule } from '~/lib/module';

defineFrontendModule({
  name: 'connections',
  maintainer: 'cella',
  packages: ['frontend', 'backend'],
  description:
    "An organization's LTI connections: the LTI platforms the app is registered at as an LTI tool, connected by a one-use registration link from the Integrations card of organization settings.",
});
