// review:unreviewed

import { z } from '@hono/zod-openapi';
import { accessScopes, hierarchy } from 'shared';
import { createXRoutes, json, jsonBody, xRoute } from '#/core/x-routes';
import { actorGuard, orgGuard, tenantGuard, userGuard } from '#/middlewares/guard';
import { bulkPointsLimiter, singlePointsLimiter, streamConnectLimiter } from '#/middlewares/rate-limiter/limiters';
import { mockCatchupResponse } from '#/modules/entities/entities-mocks';
import { channelArchiveBodySchema, checkSlugBodySchema, slugAvailabilitySchema } from '#/modules/entities/entities-schema';
import { batchRejectionsSchema, organizationParamSchema, streamCatchupBodySchema, streamCatchupResponseSchema } from '#/schemas';
import { streamChangeSchema, streamErrorSchema, streamPingSchema, streamSignalSchema } from '#/schemas/stream-schemas';

// Allow update scope for any channel type; the handler validates the specific channel type from the body.
const channelWriteScopes = hierarchy.channelTypes.map((type) => accessScopes.required(type, 'update'));

export const entityRoutes = createXRoutes(['entities', 'cella'], {
  checkSlug: xRoute({
    method: 'post',
    // On the channels below the organization: a custom method on `/{organizationId}` itself would be a conditional write of it.
    path: '/organizations/{organizationId}/channels/~check-slug',
    xGuard: [userGuard, tenantGuard],
    xRateLimiter: [singlePointsLimiter],
    summary: 'Check slug',
    description:
      'Checks whether a slug is available for a channel type below the organization. Such a slug is unique within its organization and may be reused in other organizations. An organization slug has its own check.',
    request: { params: organizationParamSchema, body: jsonBody(checkSlugBodySchema) },
    responses: { 200: json('Slug availability', slugAvailabilitySchema) },
  }),

  archiveChannel: xRoute({
    method: 'post',
    path: '/organizations/{organizationId}/channels/~archive',
    xGuard: [actorGuard, tenantGuard, orgGuard],
    xScope: channelWriteScopes,
    xRateLimiter: [bulkPointsLimiter],
    summary: 'Archive channel',
    description:
      'Archives a channel under an organization, making it and its child channels read-only until unarchived (members can still leave or be removed, and reads/streams continue). Child channels keep their own archived flag unless `includeDescendants` is set. Requires update permission on the channel; organizations are archived at the tenant level instead.',
    request: { params: organizationParamSchema, body: jsonBody(channelArchiveBodySchema) },
    responses: {
      200: json(
        'Channel archived\n\n`rejectedIds` lists descendant channels the caller can read but cannot update; those remain unchanged.',
        batchRejectionsSchema,
      ),
    },
  }),

  unarchiveChannel: xRoute({
    method: 'post',
    path: '/organizations/{organizationId}/channels/~unarchive',
    xGuard: [actorGuard, tenantGuard, orgGuard],
    xScope: channelWriteScopes,
    xRateLimiter: [bulkPointsLimiter],
    summary: 'Unarchive channel',
    description:
      'Reopens an archived channel under an organization. Descendant channels keep their own archived flag unless `includeDescendants` clears it, and any descendant still flagged remains read-only. Requires update permission on the channel.',
    request: { params: organizationParamSchema, body: jsonBody(channelArchiveBodySchema) },
    responses: {
      200: json(
        'Channel unarchived\n\n`rejectedIds` lists descendant channels the caller can read but cannot update; those remain unchanged.',
        batchRejectionsSchema,
      ),
    },
  }),

  getMyStream: xRoute({
    method: 'get',
    path: '/me/stream',
    xGuard: [userGuard],
    xAnonymous: true,
    xRateLimiter: [streamConnectLimiter],
    summary: 'SSE stream',
    description:
      'Opens an SSE stream of ID-only change notifications for the current user. Emits `change` events for readable product rows and `signal` events for other updates such as memberships and inbox items.',
    responses: {
      200: {
        description: 'SSE stream started\n\nEach `change`, `signal`, `ping`, or `error` event carries one of these frames as its data.',
        content: { 'text/event-stream': { schema: z.union([streamChangeSchema, streamSignalSchema, streamPingSchema, streamErrorSchema]) } },
      },
    },
  }),

  catchUpMyStream: xRoute({
    method: 'post',
    path: '/me/stream/~catch-up',
    xGuard: [userGuard],
    xAnonymous: true,
    xRateLimiter: [singlePointsLimiter],
    summary: 'Stream catchup',
    description:
      "Returns changes missed since the client's last sync: for each declared lane (organization, product type, and cursor) the caller can read, its frontier and the last move of a row to another channel, and per organization its signal counters and sync counter generation.",
    request: { body: jsonBody(streamCatchupBodySchema) },
    responses: { 200: json('Catchup response', streamCatchupResponseSchema, mockCatchupResponse()) },
  }),
});
