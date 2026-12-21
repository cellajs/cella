// review:unreviewed

import { defineBackendModule } from '#/lib/module';

defineBackendModule({
  name: 'actors',
  maintainer: 'cella',
  packages: ['backend'],
  description: 'Actors that perform writes, including users and service accounts.',
});
