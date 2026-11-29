import { defineBackendModule } from '#/lib/module';
import { notificationHandlers } from '#/modules/notification/notification-handlers';
import { runDigest } from '#/modules/notification/operations/run-digest';

defineBackendModule({
  name: 'notifications',
  owner: 'cella',
  scope: ['frontend', 'backend'],
  description: `Per-recipient inbox for mentions and addressed activity, plus the daily/weekly
    email digest. Product modules opt in by declaring a notifications source on their own
    defineBackendModule call (who counts as a recipient is the only app-specific part); with no
    source declared the whole module is dormant. Rows are partitioned by createdAt so retention is
    automatic, and excluded from CDC because they are per-user state, not synced content.`,
  jobs: [{ name: 'notification-digest', cron: '0 * * * *', run: () => runDigest() }],
  routes: [{ path: '/', app: notificationHandlers }],
  // A mail provider's one-click unsubscribe (RFC 8058): a form post with no Origin, authorized by the token in its URL alone.
  crossSiteRequests: [{ matches: (ctx) => ctx.req.method === 'POST' && ctx.req.path.endsWith('/notifications/unsubscribe') }],
  signals: [
    { type: 'notification.created', audiences: ['user'] },
    { type: 'notification.read', audiences: ['user'] },
  ],
});
