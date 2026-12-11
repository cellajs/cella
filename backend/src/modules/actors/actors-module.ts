// review status:unreviewed

import { defineBackendModule } from '#/lib/module';

defineBackendModule({
  name: 'actors',
  maintainer: 'cella',
  packages: ['backend'],
  description: 'Who writes rows: users and service accounts.',
});
