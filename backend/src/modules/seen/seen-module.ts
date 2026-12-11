// review status:unreviewed

import { defineBackendModule } from '#/lib/module';
import { seenHandlers, unseenHandlers } from '#/modules/seen/seen-handlers';

defineBackendModule({
  name: 'seen',
  maintainer: 'cella',
  packages: ['frontend', 'backend'],
  description: 'Endpoints for tracking entity view counts and marking entities as seen by the current user.',
  routes: [
    { path: '/me', app: unseenHandlers },
    { path: '/tenants/:tenantId/organizations/:organizationId', app: seenHandlers },
  ],
});
