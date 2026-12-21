// review:unreviewed

import { defineBackendModule } from '#/lib/module';
import { meHandlers } from '#/modules/me/me-handlers';

defineBackendModule({
  name: 'me',
  maintainer: 'cella',
  packages: ['frontend', 'backend'],
  description: `Endpoints scoped to the currently authenticated user's session, profile, and preferences. Unlike the
    users endpoints that read other accounts, these routes operate solely on the active user with dedicated
    authorization.`,
  routes: [{ path: '/me', app: meHandlers }],
});
