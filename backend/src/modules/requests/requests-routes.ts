import { createXRoutes, errors, json, jsonBody, xRoute } from '#/core/x-routes';
import { publicGuard, stepUpFactorGuard, sysAdminGuard, userGuard } from '#/middlewares/guard';
import { isNoBot } from '#/middlewares/is-no-bot';
import { bulkPointsLimiter, spamLimiter } from '#/middlewares/rate-limiter/limiters';
import { mockPaginatedRequestsResponse } from '#/modules/requests/requests-mocks';
import { requestCreateBodySchema, requestListQuerySchema, requestSchema } from '#/modules/requests/requests-schema';
import { batchResponseSchema, idsBodySchema, paginationSchema } from '#/schemas';

export const requestRoutes = createXRoutes(['requests', 'cella'], {
  createRequest: xRoute({
    method: 'post',
    path: '/',
    xGuard: [publicGuard],
    xRateLimiter: [spamLimiter],
    middleware: [isNoBot],
    summary: 'Create request',
    description:
      'Submits a request: a contact form message, an info request or a waitlist entry. Every submission gets the same answer: a waitlist entry from an address that has an account gets an email pointing to sign-in, and a repeat of a waitlist entry or info request is dropped. A waitlist entry answers 404 while the app keeps no waitlist.',
    request: { body: jsonBody(requestCreateBodySchema) },
    responses: { 204: { description: 'Request received' }, ...errors(404) },
  }),
  listRequests: xRoute({
    method: 'get',
    path: '/',
    xGuard: [userGuard, sysAdminGuard],
    summary: 'Get list of requests',
    description: 'Returns a list of submitted requests of every kind: contact form, info request and waitlist.',
    request: { query: requestListQuerySchema },
    responses: { 200: json('Requests', paginationSchema(requestSchema), mockPaginatedRequestsResponse()) },
  }),
  batchDeleteRequests: xRoute({
    method: 'post',
    path: '/~batch-delete',
    xGuard: [userGuard, sysAdminGuard, stepUpFactorGuard],
    xRateLimiter: [bulkPointsLimiter],
    summary: 'Delete requests',
    description: 'Deletes one or more requests from the system by their IDs. An ID that names no request comes back in `rejectedIds`.',
    request: { body: jsonBody(idsBodySchema()) },
    responses: { 200: json('Success', batchResponseSchema()) },
  }),
});
