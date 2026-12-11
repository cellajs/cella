// review status:unreviewed

import { defineBackendModule } from '#/lib/module';
import { shareLinkHandlers } from '#/modules/share-links/share-links-handlers';

defineBackendModule({
  name: 'share-links',
  maintainer: 'cella',
  packages: ['backend'],
  routes: [{ path: '/links', app: shareLinkHandlers }],
  description: `Share links: a 12-character \`/{code}\` opens the one product row shared under it, and \`/{code}/a7\`
    adds a label that names the row. The routes serve the unfurl of the row's visitor view, which sends a browser on to
    the share's page in the app.`,
});
