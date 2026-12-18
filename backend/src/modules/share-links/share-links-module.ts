// review:unreviewed

import { defineBackendModule } from '#/lib/module';
import { shareLinkHandlers } from '#/modules/share-links/share-links-handlers';

defineBackendModule({
  name: 'share-links',
  maintainer: 'cella',
  packages: ['backend'],
  routes: [{ path: '/links', app: shareLinkHandlers }],
  description: `Links by code: a 12-character share code at \`/{code}\` opens the one product row shared under it to a visitor, through
    the unfurl of its visitor view. A 10-character link code is the short address of any product row: its page sends a
    browser on to the app, which asks \`/{code}:locate\` where the row sits for a signed-in reader of it. A label such as
    \`/{code}/a7\` names the row for a person and decides nothing.`,
});
