// review:unreviewed

import { createXRoutes, errors, json, jsonBody, xRoute } from '#/core/x-routes';
import { publicGuard, sysAdminGuard, userGuard } from '#/middlewares/guard';
import { bulkPointsLimiter, spamLimiter } from '#/middlewares/rate-limiter/limiters';
import { requireNoBot } from '#/middlewares/require-no-bot';
import { mockSubmissionsPageResponse } from '#/modules/submissions/submissions-mocks';
import { submissionCreateBodySchema, submissionListQuerySchema, submissionSchema } from '#/modules/submissions/submissions-schema';
import { batchRejectionsSchema, idsBodySchema, listPageSchema } from '#/schemas';

export const submissionRoutes = createXRoutes(['submissions', 'cella'], {
  createSubmission: xRoute({
    method: 'post',
    path: '/',
    xGuard: [publicGuard],
    xRateLimiter: [spamLimiter],
    middleware: [requireNoBot],
    summary: 'Create submission',
    description:
      'Submits a contact message, info request, or waitlist entry. Returns the same 204 response for valid submissions; waitlist entries for existing accounts trigger a sign-in email, duplicate waitlist or info requests are ignored, and waitlist entries return 404 when the waitlist is disabled.',
    request: { body: jsonBody(submissionCreateBodySchema) },
    responses: { 204: { description: 'Submission received' }, ...errors(404) },
  }),
  listSubmissions: xRoute({
    method: 'get',
    path: '/',
    xGuard: [userGuard, sysAdminGuard],
    summary: 'Get list of submissions',
    description: 'Lists all submissions across contact forms, info requests, and waitlist entries.',
    request: { query: submissionListQuerySchema },
    responses: { 200: json('Submissions', listPageSchema(submissionSchema), mockSubmissionsPageResponse()) },
  }),
  approveSubmissions: xRoute({
    method: 'post',
    path: '/~approve',
    xGuard: [userGuard, sysAdminGuard],
    xRateLimiter: [spamLimiter, bulkPointsLimiter],
    summary: 'Approve submissions',
    description:
      'Approves waitlist submissions by ID: each address may sign up and create its own organization, and gets an email saying so. Submissions of another kind, approved before, or from an address an account holds are returned in `rejectedIds`.',
    request: { body: jsonBody(idsBodySchema()) },
    responses: { 200: json('Success', batchRejectionsSchema) },
  }),
  batchDeleteSubmissions: xRoute({
    method: 'post',
    path: '/~batch-delete',
    xGuard: [userGuard, sysAdminGuard],
    xRateLimiter: [bulkPointsLimiter],
    summary: 'Delete submissions',
    description: 'Deletes one or more submissions by ID. IDs that match no submission are returned in `rejectedIds`.',
    request: { body: jsonBody(idsBodySchema()) },
    responses: { 200: json('Success', batchRejectionsSchema) },
  }),
});
