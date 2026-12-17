// review:unreviewed

import { z } from '@hono/zod-openapi';
import { createXRoutes, errors, json, xRoute } from '#/core/x-routes';
import { publicGuard, stepUpCodeGuard, userGuard } from '#/middlewares/guard';
import { singlePointsLimiter, spamLimiter, tokenLimiter } from '#/middlewares/rate-limiter/limiters';
import { requireNoBot } from '#/middlewares/require-no-bot';
import {
  ssoCallbackQuerySchema,
  ssoConnectionParamSchema,
  ssoEntrySchema,
  ssoFederationParamSchema,
  ssoStartQuerySchema,
} from '#/modules/auth/flows/sso/sso-schema';
import { cookieSchema, locationSchema } from '#/schemas';

export const authSsoRoutes = createXRoutes(['auth', 'cella'], {
  getSsoEntry: xRoute({
    method: 'get',
    path: '/sso/connections/{connectionId}',
    xEnabledBy: { authMethod: 'sso' },
    xGuard: [publicGuard],
    summary: 'Get an SSO entry',
    description:
      "What the entry page of an institution's sign-in shows: the organization, the institution and whether sign-in is active. Public by the connection id, the link an institution shares with its members.",
    request: { params: ssoConnectionParamSchema },
    responses: { 200: json('SSO entry', ssoEntrySchema), ...errors(404) },
  }),
  startSsoAddIdentity: xRoute({
    method: 'post',
    path: '/sso/add-identity',
    xEnabledBy: { authMethod: 'sso' },
    xGuard: [userGuard, stepUpCodeGuard],
    xRateLimiter: [singlePointsLimiter],
    summary: 'Start adding an institution identity',
    description:
      "Ties this browser's next institution sign-in with `kind=add-identity` to the current user, for ten minutes and once: the callback adds that identity to the user that started it. Call it right before sending the browser there.",
    responses: { 204: { description: 'Identity add started', headers: z.object({ 'Set-Cookie': cookieSchema }) } },
  }),
  startSso: xRoute({
    method: 'get',
    path: '/sso/connections/{connectionId}/start',
    xEnabledBy: { authMethod: 'sso' },
    xGuard: [publicGuard],
    summary: 'Sign in through an institution',
    description:
      "Sends the browser to the connection's federation, straight to the institution's identity providers, so its own picker is skipped. `kind=add-identity` adds the institution identity to the signed-in user instead; other types are refused.",
    request: { params: ssoConnectionParamSchema, query: ssoStartQuerySchema },
    responses: { 302: { description: 'Redirect to the federation', headers: locationSchema }, ...errors(401, 403, 404) },
  }),
  startSsoFederation: xRoute({
    method: 'get',
    path: '/sso/federations/{federation}/start',
    xEnabledBy: { authMethod: 'sso' },
    xGuard: [publicGuard],
    summary: 'Sign in through a federation',
    description:
      "Sends the browser to the federation without naming an institution: the federation's own picker lists the connected ones, and the callback finds the connection by the institution the sign-in asserts.",
    request: { params: ssoFederationParamSchema, query: ssoStartQuerySchema },
    responses: { 302: { description: 'Redirect to the federation', headers: locationSchema }, ...errors(401, 404) },
  }),
  ssoCallback: xRoute({
    method: 'get',
    path: '/sso/callback',
    xEnabledBy: { authMethod: 'sso' },
    xGuard: [publicGuard],
    xRateLimiter: [tokenLimiter('sso')],
    summary: 'Callback for SSO',
    description:
      'The redirect URI registered at every federation. Verifies the tokens, asserts the institution against the connection, signs the user in (creating the account and its membership on a first sign-in) or links the identity, and redirects to the frontend.',
    request: { query: ssoCallbackQuerySchema },
    responses: { 302: { description: 'Redirect to frontend', headers: locationSchema }, ...errors(401, 403, 404, 409) },
  }),
  sendSsoRecoveryLink: xRoute({
    method: 'post',
    path: '/send-sso-recovery-link',
    xEnabledBy: { authMethod: 'sso' },
    xGuard: [publicGuard],
    xRateLimiter: [spamLimiter],
    middleware: requireNoBot,
    summary: 'Send an SSO recovery link',
    description:
      'For a browser whose institution sign-in was refused because an account already holds the asserted address or the institution does not prove it: emails a magic link to that address, which returns to the account page to add the institution identity. Takes no input; the browser holds the offer for ten minutes and spends it by asking.',
    responses: {
      200: json('Recovery link sent\n\nThe body names the address the link went to.', z.object({ email: z.string() })),
      ...errors(401, 403),
    },
  }),
});
