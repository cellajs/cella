// review status:unreviewed

import { defineBackendModule } from '#/lib/module';
import type { BundleModel } from '#/modules/bundle/bundle-db';
import { bundleHandlers } from '#/modules/bundle/bundle-handlers';
import type { NotificationCandidate, NotificationSubjectRow } from '#/modules/notification/notification-sources';

/** The packer's callback: a form post with no Origin. */
const notifyPath = /^\/tenants\/[^/]+\/organizations\/[^/]+\/bundles\/~notify$/;

type BundleSubjectRow = NotificationSubjectRow & Pick<BundleModel, 'status'>;

defineBackendModule({
  name: 'bundles',
  maintainer: 'cella',
  packages: ['frontend', 'backend'],
  description: `Endpoints for exports: zips of what a member exported, which only they read and download for a few
    days. The browser composes the entries; Transloadit fetches the files by signed URLs, takes the text entries by
    upload and stores each zip in the private bucket: no file passes through the API.`,
  securityEvents: [
    { type: 'bundle.requested', kind: 'access', details: ['channelType', 'channelId', 'volumeCount', 'fileCount', 'totalBytes'] },
    { type: 'bundle.downloaded', kind: 'access', details: ['volume'] },
    { type: 'bundle.deleted', kind: 'access', details: ['status'] },
  ],
  product: {
    entityType: 'bundle',
    // The creator hears once a bundle settles: the settle names no actor, and the fan-out skips nobody as its writer.
    notifications: {
      resolveRecipients: async (_tx, row: BundleSubjectRow): Promise<NotificationCandidate[]> => {
        if (!row.createdBy) return [];
        if (row.status === 'ready') return [{ userId: row.createdBy, kind: 'bundle.ready' }];
        if (row.status === 'failed') return [{ userId: row.createdBy, kind: 'bundle.failed' }];
        return [];
      },
    },
  },
  routes: [{ path: '/tenants/:tenantId/organizations/:organizationId/bundles', app: bundleHandlers }],
  crossSiteRequests: [{ matches: (ctx) => ctx.req.method === 'POST' && notifyPath.test(ctx.req.path) }],
});
