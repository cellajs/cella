// review:unreviewed

import { z } from '@hono/zod-openapi';
import { createXRoutes, errors, json, jsonBody, xRoute } from '#/core/x-routes';
import { publicGuard } from '#/middlewares/guard';
import { magicLinkLimiter, recognizedMagicLinkLimiter, spamLimiter, tokenLimiter } from '#/middlewares/rate-limiter/limiters';
import { requireNoBot } from '#/middlewares/require-no-bot';
import { magicLinkBodySchema } from '#/modules/auth/flows/magic/magic-schema';
import { locationSchema } from '#/schemas';

export const authMagicLinkRoutes = createXRoutes(['auth', 'cella'], {
  sendMagicLink: xRoute({
    method: 'post',
    path: '/send-magic-link',
    xEnabledBy: { authMethod: 'magic' },
    xGuard: [publicGuard],
    xRateLimiter: [magicLinkLimiter, recognizedMagicLinkLimiter, spamLimiter],
    middleware: requireNoBot,
    summary: 'Send magic link',
    description:
      'Sends a magic link sign-in email to the specified address and returns 204 regardless of whether an account exists. Accounts whose organization requires SSO receive an email pointing to the institution sign-in instead; browsers that previously signed in to that account receive 403 `sso_required`.',
    request: { body: jsonBody(magicLinkBodySchema) },
    responses: {
      204: {
        description: 'Accepted\n\nIdentical response whether a sign-in link, an SSO notice, or nothing was emailed, preventing account enumeration.',
      },
      ...errors(403),
    },
  }),
  getPendingMagicLink: xRoute({
    method: 'get',
    path: '/pending-magic-link',
    xEnabledBy: { authMethod: 'magic' },
    xGuard: [publicGuard],
    xRateLimiter: [tokenLimiter('magic')],
    summary: 'Get pending magic link',
    description:
      'Returns the email address for a magic link opened in a browser that did not request it, allowing the user to verify the account before confirming.',
    responses: {
      200: json('Pending sign-in email\n\nThe full email address the pending magic link signs in to.', z.object({ email: z.string() })),
      ...errors(401),
    },
  }),
  confirmMagicLink: xRoute({
    method: 'post',
    path: '/confirm-magic-link',
    xEnabledBy: { authMethod: 'magic' },
    xGuard: [publicGuard],
    xRateLimiter: [tokenLimiter('magic')],
    summary: 'Confirm magic link',
    description:
      'Completes sign-in for the magic link held by this browser after confirmation on the app page. Expects a same-origin form POST and redirects to the app.',
    responses: { 303: { description: 'Redirect to the app after sign-in', headers: locationSchema }, ...errors(401, 403, 404, 409) },
  }),
});
