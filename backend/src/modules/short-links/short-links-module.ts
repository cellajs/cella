// review:unreviewed

import { defineBackendModule } from '#/lib/module';
import { shortLinkHandlers } from '#/modules/short-links/short-links-handlers';

defineBackendModule({
  name: 'short-links',
  maintainer: 'cella',
  packages: ['backend'],
  routes: [{ path: '/links', app: shortLinkHandlers }],
  description: `Links by code: a link code at \`/{code}\` is the short address of a product row. Its page sends a browser on to
    the app, which asks \`/{code}:locate\` where the row sits for a signed-in reader of it. While the row is shared, the
    page is the unfurl of the row's visitor view and opens that view to a visitor. A label such as \`/{code}/a7\` names
    the row for a person and decides nothing.`,
});
