// review:unreviewed

import { createXRoutes, errors, json, jsonBody, xRoute } from '#/core/x-routes';
import { publicGuard, sysAdminGuard, userGuard } from '#/middlewares/guard';
import { bulkPointsLimiter, spamLimiter } from '#/middlewares/rate-limiter/limiters';
import { requireNoBot } from '#/middlewares/require-no-bot';
import { mockSubmissionsPageResponse } from '#/modules/submissions/submissions-mocks';
import { submissionCreateBodySchema, submissionListQuerySchema, submissionSchema } from '#/modules/submissions/submissions-schema';
import { batchResponseSchema, idsBodySchema, listPageSchema } from '#/schemas';

export const submissionRoutes = createXRoutes(['submissions', 'cella'], {
  createSubmission: xRoute({
    method: 'post',
    path: '/',
    xGuard: [publicGuard],
    xRateLimiter: [spamLimiter],
    middleware: [requireNoBot],
    summary: 'Create submission',
    description:
      'Submits a contact form message, an info request or a waitlist entry. Every submission gets the same answer: a waitlist entry from an address that has an account gets an email pointing to sign-in, and a repeat of a waitlist entry or info request is dropped. A waitlist entry answers 404 while the app keeps no waitlist.',
    request: { body: jsonBody(submissionCreateBodySchema) },
    responses: { 204: { description: 'Submission received' }, ...errors(404) },
  }),
  listSubmissions: xRoute({
    method: 'get',
    path: '/',
    xGuard: [userGuard, sysAdminGuard],
    summary: 'Get list of submissions',
    description: 'Returns a list of submissions of every kind: contact form, info request and waitlist.',
    request: { query: submissionListQuerySchema },
    responses: { 200: json('Submissions', listPageSchema(submissionSchema), mockSubmissionsPageResponse()) },
  }),
  batchDeleteSubmissions: xRoute({
    method: 'post',
    path: '/~batch-delete',
    xGuard: [userGuard, sysAdminGuard],
    xRateLimiter: [bulkPointsLimiter],
    summary: 'Delete submissions',
    description: 'Deletes one or more submissions from the system by their IDs. An ID that names no submission comes back in `refusedIds`.',
    request: { body: jsonBody(idsBodySchema()) },
    responses: { 200: json('Success', batchResponseSchema()) },
  }),
});
