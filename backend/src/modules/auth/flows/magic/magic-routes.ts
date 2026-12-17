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
      "Sends a magic link sign-in email to the specified address. Returns 204 whether or not the address has an account. An account whose organization requires its institution's sign-in gets an email pointing there; only a browser that signed in to that account gets 403 `sso_required` instead.",
    request: { body: jsonBody(magicLinkBodySchema) },
    responses: {
      204: {
        description:
          "Accepted\n\nThe same answer whether a sign-in link, a pointer to the institution's sign-in or nothing was emailed, so it does not tell whether the address has an account.",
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
      'For a magic link opened in a browser that did not request it: the address it signs in, so the holder can recognize the account before confirming.',
    responses: {
      200: json(
        'Pending sign-in address\n\nThe full address the pending link signs in to, as the confirm page shows it.',
        z.object({ email: z.string() }),
      ),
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
      'Signs in with the magic link this browser holds, confirmed from the app page. A form post from the app origin; redirects like opening the link.',
    responses: { 303: { description: 'Signed in, redirect to the app', headers: locationSchema }, ...errors(401, 403, 404, 409) },
  }),
});
