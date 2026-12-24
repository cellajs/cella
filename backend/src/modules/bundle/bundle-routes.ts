// review:unreviewed

import { createXRoutes, errors, json, jsonBody, xRoute } from '#/core/x-routes';
import { actorGuard, orgGuard, publicGuard, tenantGuard } from '#/middlewares/guard';
import {
  bulkPointsLimiter,
  bundleLimiter,
  bundleNotifyLimiter,
  bundleRefreshLimiter,
  presignedUrlLimiter,
} from '#/middlewares/rate-limiter/limiters';
import { mockBundlesPageResponse, mockCreateBundleBody, mockStartBundleVolumeBody } from '#/modules/bundle/bundle-mocks';
import {
  bundleCreateBodyStxSchema,
  bundleDownloadBodySchema,
  bundleDownloadSchema,
  bundleListQuerySchema,
  bundleNotifyFormSchema,
  bundleNotifyQuerySchema,
  bundleParamSchema,
  bundleSchema,
  bundleStartVolumeBodySchema,
  bundleUploadTargetSchema,
} from '#/modules/bundle/bundle-schema';
import { batchResponseSchema, idsWithStxBodySchema, organizationParamSchema, productListResponseSchema } from '#/schemas';

export const bundleRoutes = createXRoutes(['bundles', 'cella', 'product'], {
  listBundles: xRoute({
    method: 'get',
    path: '/',
    xEnabledBy: { product: 'bundle' },
    xGuard: [actorGuard, tenantGuard, orgGuard],
    xScope: 'bundle:read',
    summary: 'Get bundles',
    description: "Returns a paginated list of the caller's private bundles in the organization.",
    request: { params: organizationParamSchema, query: bundleListQuerySchema },
    responses: { 200: json('Bundles', productListResponseSchema('bundle', bundleSchema), mockBundlesPageResponse()) },
  }),
  createBundle: xRoute({
    method: 'post',
    path: '/',
    xEnabledBy: { product: 'bundle' },
    xGuard: [actorGuard, tenantGuard, orgGuard],
    xScope: 'bundle:write',
    xRateLimiter: [bundleLimiter],
    summary: 'Create bundle',
    description:
      "Creates a bundle of pending volumes scoped to the organization or a readable channel, subject to the tenant quota and the caller's active-bundle limit. Start each volume afterward via `startBundleVolume`; retrying with the same ID returns the existing bundle (200).",
    request: { params: organizationParamSchema, body: jsonBody(bundleCreateBodyStxSchema, mockCreateBundleBody()) },
    responses: {
      200: json('Bundle already exists\n\nA previous request with the same ID already created this bundle; no new row was inserted.', bundleSchema),
      201: json('Bundle created', bundleSchema),
      ...errors(409),
    },
  }),
  getBundle: xRoute({
    method: 'get',
    path: '/{bundleId}',
    xEnabledBy: { product: 'bundle' },
    xGuard: [actorGuard, tenantGuard, orgGuard],
    xScope: 'bundle:read',
    summary: 'Get bundle',
    description: "Returns one of the caller's bundles by ID.",
    request: { params: bundleParamSchema },
    responses: { 200: json('Bundle', bundleSchema) },
  }),
  startBundleVolume: xRoute({
    method: 'post',
    path: '/{bundleId}/~start-volume',
    xEnabledBy: { product: 'bundle' },
    xGuard: [actorGuard, tenantGuard, orgGuard],
    xScope: 'bundle:write',
    xRateLimiter: [bundleLimiter],
    summary: 'Start bundle volume',
    description:
      'Starts packing a volume within 12 hours of bundle creation, validating file paths and read permissions before instructing the packer to fetch signed URLs and wait for tus uploads to `tusUrl` (each with `path` and `assemblyUrl` metadata). Concurrent start attempts return 409, while retries after upload starts return the same target. Unreadable files reject the entire request without identifying them; readable files that cannot be signed are skipped and counted in `filesMissing`.',
    request: { params: bundleParamSchema, body: jsonBody(bundleStartVolumeBodySchema, mockStartBundleVolumeBody()) },
    responses: { 200: json('Upload target', bundleUploadTargetSchema), ...errors(409) },
  }),
  refreshBundle: xRoute({
    method: 'post',
    path: '/{bundleId}/~refresh',
    xEnabledBy: { product: 'bundle' },
    xGuard: [actorGuard, tenantGuard, orgGuard],
    xScope: 'bundle:read',
    xRateLimiter: [bundleRefreshLimiter],
    summary: 'Refresh bundle',
    description:
      'Queries the packer for the status of in-progress volumes and records their outcomes when a callback was missed. Volumes still packing 1 hour after start, and unstarted volumes in a bundle idle for 1 hour, are marked failed.',
    request: { params: bundleParamSchema },
    responses: { 200: json('Bundle', bundleSchema) },
  }),
  downloadBundle: xRoute({
    method: 'post',
    path: '/{bundleId}/~download',
    xEnabledBy: { product: 'bundle' },
    xGuard: [actorGuard, tenantGuard, orgGuard],
    xScope: 'bundle:read',
    xRateLimiter: [presignedUrlLimiter],
    summary: 'Download bundle volume',
    description: 'Returns a signed download URL for a zip volume of a ready bundle and records the download as an activity.',
    request: { params: bundleParamSchema, body: jsonBody(bundleDownloadBodySchema, { volume: 1 }) },
    responses: { 200: json('Download URL', bundleDownloadSchema), ...errors(409) },
  }),
  // On the collection: a route at `/{bundleId}` takes If-Match, which `getValidProduct` checks, and the callback has no caller.
  notifyBundle: xRoute({
    method: 'post',
    path: '/~notify',
    xEnabledBy: { product: 'bundle' },
    xGuard: [publicGuard],
    xRateLimiter: [bundleNotifyLimiter],
    summary: 'Notify bundle volume',
    description:
      "Unauthenticated form webhook called by the packer when a volume's Assembly finishes. Requires a valid packer signature over the `transloadit` field along with the volume's token and Assembly ID; duplicate callbacks are idempotent.",
    request: {
      params: organizationParamSchema,
      query: bundleNotifyQuerySchema,
      body: { content: { 'application/x-www-form-urlencoded': { schema: bundleNotifyFormSchema } }, required: true },
    },
    responses: { 204: { description: 'Recorded' }, ...errors(401) },
  }),
  batchDeleteBundles: xRoute({
    method: 'post',
    path: '/~batch-delete',
    xEnabledBy: { product: 'bundle' },
    xGuard: [actorGuard, tenantGuard, orgGuard],
    xScope: 'bundle:write',
    xRateLimiter: [bulkPointsLimiter],
    summary: 'Delete bundles',
    description: "Deletes the caller's own bundles by ID, immediately removing their zip files and cancelling any volumes still packing.",
    request: { params: organizationParamSchema, body: jsonBody(idsWithStxBodySchema()) },
    responses: { 200: json('Success', batchResponseSchema()) },
  }),
});
