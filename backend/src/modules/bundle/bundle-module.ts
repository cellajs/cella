import type { NotificationCandidate, NotificationSubjectRow } from '#/lib/module';
import { defineBackendModule } from '#/lib/module';
import type { BundleModel } from '#/modules/bundle/bundle-db';
import { bundleHandlers } from '#/modules/bundle/bundle-handlers';

/** Transloadit's notification of a volume: a form post with no Origin, proved by its signature and the volume's token. */
const notifyPath = /^\/tenants\/[^/]+\/organizations\/[^/]+\/bundles\/~notify$/;

type BundleSubjectRow = NotificationSubjectRow & Pick<BundleModel, 'status'>;

defineBackendModule({
  name: 'bundles',
  owner: 'cella',
  scope: ['frontend', 'backend'],
  description: `Endpoints for export archives: zips of what a member exported, which only they read and download for a few
    days. The browser composes the entries; Transloadit fetches the files by signed links, takes the text entries by
    upload and stores each zip in the private bucket: no file passes through the API.`,
  productEntity: 'bundle',
  // The creator hears once a bundle settles. The settle names no actor: the fan-out skips nobody as its writer.
  notifications: {
    resolveRecipients: async (_tx, row: BundleSubjectRow): Promise<NotificationCandidate[]> => {
      if (!row.createdBy) return [];
      if (row.status === 'ready') return [{ userId: row.createdBy, kind: 'bundle.ready' }];
      if (row.status === 'failed') return [{ userId: row.createdBy, kind: 'bundle.failed' }];
      return [];
    },
  },
  securityEvents: [
    { type: 'bundle.requested', category: 'access', details: ['scopeType', 'scopeId', 'volumeCount', 'fileCount', 'totalBytes'] },
    { type: 'bundle.downloaded', category: 'access', details: ['volume'] },
    { type: 'bundle.deleted', category: 'access', details: ['status'] },
  ],
  routes: [{ path: '/tenants/:tenantId/organizations/:organizationId/bundles', app: bundleHandlers }],
  crossSiteRequests: [{ matches: (ctx) => ctx.req.method === 'POST' && notifyPath.test(ctx.req.path) }],
});
