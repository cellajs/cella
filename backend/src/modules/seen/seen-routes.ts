// review status:unreviewed

import { createXRoutes, json, jsonBody, xRoute } from '#/core/x-routes';
import { orgGuard, tenantGuard, userGuard } from '#/middlewares/guard';
import { bulkPointsLimiter } from '#/middlewares/rate-limiter/limiters';
import { seenBatchBodySchema, seenBatchResponseSchema, unseenCountsResponseSchema } from '#/modules/seen/seen-schema';
import { tenantOrgParamSchema } from '#/schemas';

export const seenRoutes = createXRoutes(['seen', 'cella'], {
  markSeen: xRoute({
    method: 'post',
    path: '/~mark-seen',
    xGuard: [userGuard, tenantGuard, orgGuard],
    xRateLimiter: [bulkPointsLimiter],
    summary: 'Mark entities as seen',
    description:
      'Records that the current user has viewed one or more product entities. Deduplicates against existing records. Updates entity view counts for newly seen entities.',
    request: { params: tenantOrgParamSchema, body: jsonBody(seenBatchBodySchema) },
    responses: { 200: json('Seen records processed', seenBatchResponseSchema) },
  }),
  getUnseenCounts: xRoute({
    method: 'get',
    path: '/unseen-counts',
    xGuard: [userGuard],
    xAnonymous: true,
    summary: 'Get unseen counts',
    description:
      'Returns the number of unseen product entities per parent channel entity and entity type for the current user. Counts only entities created or published within the seen window: an older one is never unseen.',
    responses: { 200: json('Unseen counts\n\nKeyed by parent channel entity id, then by product entity type.', unseenCountsResponseSchema) },
  }),
});
