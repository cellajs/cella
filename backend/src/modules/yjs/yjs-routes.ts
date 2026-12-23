// review:unreviewed

import { createXRoutes, errors, json, jsonBody, xRoute } from '#/core/x-routes';
import { orgGuard, tenantGuard, userGuard } from '#/middlewares/guard';
import { yjsHttpLimiter, yjsTokenLimiter } from '#/middlewares/rate-limiter/limiters';
import {
  yjsPullBodySchema,
  yjsPullResponseSchema,
  yjsPushBodySchema,
  yjsPushResponseSchema,
  yjsTokenQuerySchema,
  yjsTokenResponseSchema,
} from '#/modules/yjs/yjs-schema';
import { organizationParamSchema } from '#/schemas';

export const yjsRoutes = createXRoutes(['yjs', 'cella'], {
  getYjsToken: xRoute({
    method: 'get',
    path: '/token',
    xEnabledBy: { service: 'yjs' },
    xGuard: [userGuard, tenantGuard, orgGuard],
    xRateLimiter: [yjsTokenLimiter],
    summary: 'Get Yjs token',
    description:
      'Returns an Ed25519-signed token for collaboratively editing a product entity the caller can update, scoped to the entity and organization with a 90-second TTL. The Yjs relay verifies it offline using the public key and closes the socket on expiry unless the client refreshes the token first. Costs no API points.',
    request: { params: organizationParamSchema, query: yjsTokenQuerySchema },
    responses: { 200: json('Yjs token', yjsTokenResponseSchema) },
  }),
  pullYjsDocument: xRoute({
    method: 'post',
    path: '/pull',
    xEnabledBy: { service: 'yjs' },
    xGuard: [userGuard, tenantGuard, orgGuard],
    xRateLimiter: [yjsHttpLimiter],
    summary: 'Pull Yjs document',
    description:
      'Returns the document seed ID, missing Yjs update diff, and server state vector for a product entity when a client cannot reach the Yjs relay (uses POST because state vectors can exceed URL limits). Unopened documents are seeded from the stored description first; an unconvertible description returns 400 `invalid_request` and leaves the document unopened. Requires update permission on the entity and costs no API points.',
    request: { params: organizationParamSchema, body: jsonBody(yjsPullBodySchema) },
    responses: { 200: json('Document diff', yjsPullResponseSchema) },
  }),
  pushYjsUpdate: xRoute({
    method: 'post',
    path: '/push',
    xEnabledBy: { service: 'yjs' },
    xGuard: [userGuard, tenantGuard, orgGuard],
    xRateLimiter: [yjsHttpLimiter],
    summary: 'Push Yjs update',
    description:
      "Appends a base64url-encoded Yjs update (max 512 KB) to a product entity's collaborative document for clients that cannot reach the Yjs relay, returning 200 once committed and forwarded to open sessions. A mismatched seed ID returns 409 `document_reseeded` with the current `meta.seedId` (or `null` if unseeded; pull to seed, then retry). Requires update permission on the entity and costs no API points.",
    request: { params: organizationParamSchema, body: jsonBody(yjsPushBodySchema) },
    responses: { 200: json('Saved', yjsPushResponseSchema), ...errors(409) },
  }),
});
