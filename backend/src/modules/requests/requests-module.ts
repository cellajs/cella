// review status:unreviewed

import { defineBackendModule } from '#/lib/module';
import { requestHandlers } from '#/modules/requests/requests-handlers';
import { accountExistsEmail, requestReceivedEmail, requestResponseEmail } from '../../../emails';

defineBackendModule({
  name: 'requests',
  maintainer: 'cella',
  packages: ['frontend', 'backend'],
  description: `Endpoints for handling incoming requests such as contact form submissions, info requests
    and waitlist entries.`,
  routes: [{ path: '/requests', app: requestHandlers }],
  emails: [accountExistsEmail, requestResponseEmail, requestReceivedEmail],
});
