// review:unreviewed

import { defineBackendModule } from '#/lib/module';
import { systemHandlers } from '#/modules/system/system-handlers';
import { newsletterEmail } from '../../../emails';

defineBackendModule({
  name: 'system',
  maintainer: 'cella',
  packages: ['backend'],
  description: `System-level endpoints for system admins to invite, update, and delete users, join organizations as an
    admin, and send newsletters to selected organizations.`,
  routes: [{ path: '/', app: systemHandlers }],
  emails: [newsletterEmail],
});
