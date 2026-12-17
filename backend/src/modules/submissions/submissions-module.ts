// review:unreviewed

import { defineBackendModule } from '#/lib/module';
import { submissionHandlers } from '#/modules/submissions/submissions-handlers';
import { accountExistsEmail, submissionReceivedEmail, submissionResponseEmail } from '../../../emails';

defineBackendModule({
  name: 'submissions',
  maintainer: 'cella',
  packages: ['frontend', 'backend'],
  description: `Endpoints for handling submissions from the public forms: contact form messages, info requests
    and waitlist entries.`,
  routes: [{ path: '/submissions', app: submissionHandlers }],
  emails: [accountExistsEmail, submissionResponseEmail, submissionReceivedEmail],
});
