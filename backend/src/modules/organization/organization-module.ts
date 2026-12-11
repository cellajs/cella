// review status:unreviewed

import { defineBackendModule } from '#/lib/module';
import { organizationHandlers, organizationListHandlers } from '#/modules/organization/organization-handlers';

defineBackendModule({
  name: 'organizations',
  maintainer: 'cella',
  packages: ['frontend', 'backend'],
  description: `Endpoints for managing organizations, which are core channel entities and the highest ancestor
    in the entity hierarchy. Organizations define access boundaries and are typically the primary unit of
    permissions and resource management.`,
  routes: [
    { path: '/tenants/-/organizations', app: organizationListHandlers },
    { path: '/tenants/:tenantId/organizations', app: organizationHandlers },
  ],
});
