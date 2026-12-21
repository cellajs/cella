// review:unreviewed

import { defineBackendModule } from '#/lib/module';
import { userHandlers } from '#/modules/user/user-handlers';

defineBackendModule({
  name: 'users',
  maintainer: 'cella',
  packages: ['frontend', 'backend'],
  description: `Endpoints for reading user profiles visible to the requesting user's roles (or all users for system
    admins). Users are global entities outside any single organization; administrative user operations live under the
    system endpoints.`,
  routes: [{ path: '/users', app: userHandlers }],
});
