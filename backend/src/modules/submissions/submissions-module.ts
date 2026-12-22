// review:unreviewed

import { defineBackendModule } from '#/lib/module';
import { submissionHandlers } from '#/modules/submissions/submissions-handlers';
import { accountExistsEmail, submissionReceivedEmail, submissionResponseEmail, waitlistApprovedEmail } from '../../../emails';

defineBackendModule({
  name: 'submissions',
  maintainer: 'cella',
  packages: ['frontend', 'backend'],
  description: `Endpoints for handling public form submissions, including contact messages, info requests, and
    waitlist entries, and for approving waitlist entries.`,
  routes: [{ path: '/submissions', app: submissionHandlers }],
  emails: [accountExistsEmail, submissionResponseEmail, submissionReceivedEmail, waitlistApprovedEmail],
});
