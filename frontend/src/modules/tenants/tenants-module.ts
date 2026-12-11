// review status:unreviewed

import { defineFrontendModule } from '~/lib/module';

defineFrontendModule({
  name: 'tenants',
  maintainer: 'cella',
  packages: ['frontend', 'backend'],
  description: 'UI for managing tenants, top-level isolation boundaries used by Row-Level Security.',
});
