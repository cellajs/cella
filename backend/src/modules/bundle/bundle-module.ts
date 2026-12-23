// review:unreviewed

import { defineBackendModule } from '#/lib/module';
import type { BundleModel } from '#/modules/bundle/bundle-db';
import { bundleHandlers } from '#/modules/bundle/bundle-handlers';
import type { NotificationCandidate, NotificationSubjectRow } from '#/modules/notification/notification-sources';

/** The packer's callback: a form post with no Origin. */
const notifyPath = /^\/organizations\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/bundles\/~notify$/;

type BundleSubjectRow = NotificationSubjectRow & Pick<BundleModel, 'status'>;

defineBackendModule({
  name: 'bundles',
  maintainer: 'cella',
  packages: ['frontend', 'backend'],
  description: `Endpoints for generating temporary ZIP exports that are accessible only to the requesting member. The
    client composes export entries while Transloadit fetches files via signed URLs and writes the finished archive to
    private storage without routing file data through the API.`,
  securityEvents: [
    { type: 'bundle.requested', kind: 'access', details: ['channelType', 'channelId', 'volumeCount', 'fileCount', 'totalBytes'] },
    { type: 'bundle.downloaded', kind: 'access', details: ['volume'] },
  ],
  product: {
    entityType: 'bundle',
    // The creator hears once a bundle settles: the settle identifies no actor, and the fan-out skips nobody as its writer.
    notifications: {
      resolveRecipients: async (_tx, row: BundleSubjectRow): Promise<NotificationCandidate[]> => {
        if (!row.createdBy) return [];
        if (row.status === 'ready') return [{ userId: row.createdBy, kind: 'bundle.ready' }];
        if (row.status === 'failed') return [{ userId: row.createdBy, kind: 'bundle.failed' }];
        return [];
      },
    },
  },
  routes: [{ path: '/organizations/:organizationId/bundles', app: bundleHandlers }],
  crossSiteRequests: [{ matches: (ctx) => ctx.req.method === 'POST' && notifyPath.test(ctx.req.path) }],
});
