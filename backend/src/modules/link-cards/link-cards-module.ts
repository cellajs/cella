// review status:unreviewed

import { defineBackendModule } from '#/lib/module';
import { linkCardHandlers } from '#/modules/link-cards/link-cards-handlers';

defineBackendModule({
  name: 'link-cards',
  maintainer: 'cella',
  packages: ['backend'],
  routes: [{ path: '/tenants/:tenantId/organizations/:organizationId/link-cards', app: linkCardHandlers }],
  description: `Link cards: a member pastes a URL, the API reads the page once and answers a card with copies of its
    image and icon in the public bucket. Readers see the card and the copies, never the page.`,
});
