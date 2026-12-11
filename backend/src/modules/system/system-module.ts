// review status:unreviewed

import { defineBackendModule } from '#/lib/module';
import { systemHandlers } from '#/modules/system/system-handlers';
import { newsletterEmail } from '../../../emails';

defineBackendModule({
  name: 'system',
  maintainer: 'cella',
  packages: ['backend'],
  description: `System level endpoints for system admins: inviting users to the app by email, updating and deleting
    any user, joining an organization as its admin, and sending a newsletter to the members of chosen organizations.`,
  routes: [{ path: '/', app: systemHandlers }],
  emails: [newsletterEmail],
});
