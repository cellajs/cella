// review:unreviewed

import { defineBackendModule } from '#/lib/module';
import { linkCardHandlers } from '#/modules/link-cards/link-cards-handlers';

defineBackendModule({
  name: 'link-cards',
  maintainer: 'cella',
  packages: ['backend'],
  routes: [{ path: '/tenants/:tenantId/organizations/:organizationId/link-cards', app: linkCardHandlers }],
  description: `Endpoints for resolving URL metadata into link cards. The API fetches the target page once, copies its
    preview image and icon to public storage, and returns the cached card without exposing the origin page to readers.`,
});
