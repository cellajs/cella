// review:unreviewed

import { defineBackendModule } from '#/lib/module';
import { serviceAccountHandlers } from '#/modules/service-accounts/service-accounts-handlers';

defineBackendModule({
  name: 'service-accounts',
  maintainer: 'cella',
  packages: ['frontend', 'backend'],
  description: `Endpoints for managing organization-scoped service accounts and their API keys. Service accounts act as
    non-deletable machine actors with an assigned role and audit provenance, and each opaque API key can restrict its
    account's permissions via scopes.`,
  routes: [{ path: '/tenants/:tenantId/organizations/:organizationId/service-accounts', app: serviceAccountHandlers }],
});
