// review status:unreviewed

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
  description: `Per-recipient inbox for mentions and addressed activity, plus the daily/weekly
    email digest. Product modules opt in by declaring a notifications source on their own
    defineBackendModule call (who counts as a recipient is the only app-specific part); with no
    source declared the whole module is dormant. The nightly retention run deletes rows by createdAt, and
    CDC excludes them because they are per-user state, not synced content.`,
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
