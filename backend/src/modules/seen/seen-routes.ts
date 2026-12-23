// review:unreviewed

import { createXRoutes, json, jsonBody, xRoute } from '#/core/x-routes';
import { orgGuard, tenantGuard, userGuard } from '#/middlewares/guard';
import { bulkPointsLimiter } from '#/middlewares/rate-limiter/limiters';
import { seenBatchBodySchema, seenBatchResponseSchema, unseenCountsResponseSchema } from '#/modules/seen/seen-schema';
import { organizationParamSchema } from '#/schemas';

export const seenRoutes = createXRoutes(['seen', 'cella'], {
  markSeen: xRoute({
    method: 'post',
    path: '/~mark-seen',
    xGuard: [userGuard, tenantGuard, orgGuard],
    xRateLimiter: [bulkPointsLimiter],
    summary: 'Mark entities as seen',
    description:
      'Records that the current user has viewed one or more product entities, deduplicating existing entries and incrementing view counts for newly seen items.',
    request: { params: organizationParamSchema, body: jsonBody(seenBatchBodySchema) },
    responses: { 200: json('Seen records processed', seenBatchResponseSchema) },
  }),
  getUnseenCounts: xRoute({
    method: 'get',
    path: '/unseen-counts',
    xGuard: [userGuard],
    xAnonymous: true,
    summary: 'Get unseen counts',
    description:
      'Returns unseen product entity counts per parent channel and entity type for the current user. Only entities created or published within the seen window are counted.',
    responses: { 200: json('Unseen counts\n\nKeyed by parent channel entity ID, then by product entity type.', unseenCountsResponseSchema) },
  }),
});
