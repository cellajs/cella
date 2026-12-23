// review:unreviewed

import { defineBackendModule } from '#/lib/module';
import { shortLinkHandlers } from '#/modules/short-links/short-links-handlers';

defineBackendModule({
  name: 'short-links',
  maintainer: 'cella',
  packages: ['backend'],
  routes: [{ path: '/links', app: shortLinkHandlers }],
  description: `Short-link endpoints (\`/+{code}\`) that resolve compact codes to product entities. Signed-in clients
    query \`/{code}:locate\` to find the entity, while shared entities render link previews and open a public visitor
    view; optional path labels such as \`/+{code}/a7\` are human-readable only and ignored during resolution.`,
});
