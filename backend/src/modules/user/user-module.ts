// review status:unreviewed

import { defineBackendModule } from '#/lib/module';
import { userHandlers } from '#/modules/user/user-handlers';

defineBackendModule({
  name: 'users',
  maintainer: 'cella',
  packages: ['frontend', 'backend'],
  description: `Endpoints for reading other users: the users the requesting user's roles let it see,
    or every user for a system admin. Unlike channel entities such as organizations, a user is a global entity that
    belongs to no organization. Administrative operations on users are system endpoints.`,
  routes: [{ path: '/users', app: userHandlers }],
});
