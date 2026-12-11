// review status:unreviewed

import { defineBackendModule } from '#/lib/module';
import { serviceAccountHandlers } from '#/modules/service-accounts/service-accounts-handlers';

defineBackendModule({
  name: 'service-accounts',
  maintainer: 'cella',
  packages: ['frontend', 'backend'],
  description: `Machine actors and their API keys. A service account is the actor an API key runs as: bound to
    the organization at a role, disabled, never deleted, named in provenance like a user. Keys are opaque secrets
    shown once; a key may narrow what its account can do through scopes, never widen it.`,
  routes: [{ path: '/tenants/:tenantId/organizations/:organizationId/service-accounts', app: serviceAccountHandlers }],
});
