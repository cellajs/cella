// review:unreviewed

import { defineBackendModule } from '#/lib/module';
import { commentEmail } from '#/modules/notification/emails/comment-email';
import { digestEmail } from '#/modules/notification/emails/digest-email';
import { mentionEmail } from '#/modules/notification/emails/mention-email';
import { notificationHandlers } from '#/modules/notification/notification-handlers';
import { runDigest } from '#/modules/notification/operations/run-digest';

defineBackendModule({
  name: 'notifications',
  maintainer: 'cella',
  packages: ['frontend', 'backend'],
  description: `Per-recipient notification inbox for mentions and addressed activity, along with scheduled daily and
    weekly email digests. Product modules opt in by registering notification sources, and records are automatically
    pruned by nightly retention.`,
  jobs: [{ name: 'notification-digest', cron: '0 * * * *', run: () => runDigest() }],
  routes: [{ path: '/', app: notificationHandlers }],
  // RFC 8058 one-click unsubscribe: an email provider's form post with no Origin, which only the URL's token authorizes.
  crossSiteRequests: [{ matches: (ctx) => ctx.req.method === 'POST' && ctx.req.path.endsWith('/notifications/unsubscribe') }],
  signals: [
    { type: 'notification.created', audiences: ['user'] },
    { type: 'notification.read', audiences: ['user'] },
  ],
  emails: [mentionEmail, commentEmail, digestEmail],
});
