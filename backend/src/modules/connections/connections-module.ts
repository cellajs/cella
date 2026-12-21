// review:unreviewed

import { defineBackendModule } from '#/lib/module';
import { connectionHandlers, organizationConnectionHandlers } from '#/modules/connections/connections-handlers';

defineBackendModule({
  name: 'connections',
  maintainer: 'cella',
  packages: ['backend'],
  description: `Endpoints for managing external identity connections, including federated SSO institutions (such as
    SURFconext) and registered LTI platforms. System admins configure tenant SSO connections and allowed institution
    domains, while organization admins register LTI connections via one-use links.`,
  routes: [
    { path: '/tenants/:tenantId/connections', app: connectionHandlers },
    { path: '/tenants/:tenantId/organizations/:organizationId/connections', app: organizationConnectionHandlers },
  ],
});
