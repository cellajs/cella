import { createXRoutes, errors, json, jsonBody, xRoute } from '#/core/x-routes';
import { actorGuard, orgGuard, publicGuard, tenantGuard } from '#/middlewares/guard';
import {
  bulkPointsLimiter,
  bundleLimiter,
  bundleNotifyLimiter,
  bundleRefreshLimiter,
  presignedUrlLimiter,
} from '#/middlewares/rate-limiter/limiters';
import { mockCreateBundleBody, mockDeleteBundlesBody, mockPaginatedBundlesResponse, mockStartBundleVolumeBody } from '#/modules/bundle/bundle-mocks';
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
import { batchResponseSchema, idsWithStxBodySchema, productListResponseSchema, tenantOrgParamSchema } from '#/schemas';

export const bundleRoutes = createXRoutes(['bundles', 'cella', 'product'], {
  listBundles: xRoute({
    method: 'get',
    path: '/',
    xEnabledBy: { product: 'bundle' },
    xGuard: [actorGuard, tenantGuard, orgGuard],
    xScope: 'bundle:read',
    summary: 'Get bundles',
    description: "Returns a paginated list of the caller's own export archives in the organization: nobody else reads them.",
    request: { params: tenantOrgParamSchema, query: bundleListQuerySchema },
    responses: { 200: json('Bundles', productListResponseSchema('bundle', bundleSchema), mockPaginatedBundlesResponse()) },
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
      "Creates an export archive as a draft of pending volumes, within the tenant quota and the caller's own cap of live archives. Its scope is the organization or one of its channels the caller reads. The client then starts each volume with `startBundleVolume`. A create sent again with the same id answers with the row the first attempt created.",
    request: { params: tenantOrgParamSchema, body: jsonBody(bundleCreateBodyStxSchema, mockCreateBundleBody()) },
    responses: {
      200: json('Created before\n\nAn earlier attempt of this create inserted the bundle; this one inserted nothing.', bundleSchema),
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
    description: "Returns one of the caller's export archives by ID.",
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
      "Starts packing one volume of the caller's own bundle, within 12 hours of its create: checks each file's path and that the caller may read each file, then has the packer fetch the files by signed links and wait for the volume's text entries, which the client uploads to `tusUrl` with tus, one upload each with its `path` and the `assemblyUrl` as metadata. Answers the bundle as the start left it. A start sent while another start of the volume runs is refused with 409, and one sent once it uploads answers the same target. A file the caller may not read refuses the whole request without naming it; one the caller reads but the server cannot sign, such as a file not uploaded yet, is left out and counted in the volume's `filesMissing`.",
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
      'Asks the packer how each volume still packing stands and records the outcome, for a notification that never arrived. A volume still packing an hour after it started fails, and so do the volumes that never started of a bundle nothing changed for an hour.',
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
    description: 'Signs a link to one zip of a ready bundle, valid for five minutes. Each download is recorded as a security event.',
    request: { params: bundleParamSchema, body: jsonBody(bundleDownloadBodySchema, { volume: 1 }) },
    responses: { 200: json('Download link', bundleDownloadSchema), ...errors(409) },
  }),
  // On the collection, the bundle in the query: a custom method at `/{bundleId}` is held to the entity's preconditions, and
  // the conditional-writes suite asks it to answer a stale If-Match with 412. The webhook has no session and no If-Match.
  notifyBundle: xRoute({
    method: 'post',
    path: '/~notify',
    xEnabledBy: { product: 'bundle' },
    xGuard: [publicGuard],
    xRateLimiter: [bundleNotifyLimiter],
    summary: 'Notify bundle volume',
    description:
      "The packer's notification that a volume's job ended, a form post without a session. It must carry the packer's signature over its `transloadit` field, and the token and job of that volume. A notification sent again changes nothing.",
    request: {
      params: tenantOrgParamSchema,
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
    description: "Deletes export archives by ID, their creator's alone. Their zips are deleted at once, and a volume still packing is cancelled.",
    request: { params: tenantOrgParamSchema, body: jsonBody(idsWithStxBodySchema(), mockDeleteBundlesBody()) },
    responses: { 200: json('Success', batchResponseSchema()) },
  }),
});
