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
    summary: 'Get SSO entry',
    description:
      "Returns public entry details for an institution's SSO sign-in page, including the organization, institution, and whether sign-in is active. Accessible publicly via the connection ID shared with members.",
    request: { params: ssoConnectionParamSchema },
    responses: { 200: json('SSO entry', ssoEntrySchema), ...errors(404) },
  }),
  startSsoAddIdentity: xRoute({
    method: 'post',
    path: '/sso/add-identity',
    xEnabledBy: { authMethod: 'sso' },
    xGuard: [userGuard, stepUpCodeGuard],
    xRateLimiter: [singlePointsLimiter],
    summary: 'Start adding institution identity',
    description:
      "Binds this browser's next `kind=add-identity` SSO sign-in to the current user for a single use within 10 minutes. Call immediately before redirecting the browser to the SSO start endpoint.",
    responses: { 204: { description: 'Identity linking initialized', headers: z.object({ 'Set-Cookie': cookieSchema }) } },
  }),
  startSso: xRoute({
    method: 'get',
    path: '/sso/connections/{connectionId}/start',
    xEnabledBy: { authMethod: 'sso' },
    xGuard: [publicGuard],
    summary: 'Sign in through institution',
    description:
      "Redirects the browser to the connection's federation and directly to the institution's identity providers, bypassing the federation picker. Setting `kind=add-identity` links the identity to the signed-in user instead; other kinds are rejected.",
    request: { params: ssoConnectionParamSchema, query: ssoStartQuerySchema },
    responses: { 302: { description: 'Redirect to the federation', headers: locationSchema }, ...errors(401, 403, 404) },
  }),
  startSsoFederation: xRoute({
    method: 'get',
    path: '/sso/federations/{federation}/start',
    xEnabledBy: { authMethod: 'sso' },
    xGuard: [publicGuard],
    summary: 'Sign in through federation',
    description:
      "Redirects the browser to the federation without specifying an institution. The federation's picker lists connected institutions, and the callback resolves the connection from the asserted institution.",
    request: { params: ssoFederationParamSchema, query: ssoStartQuerySchema },
    responses: { 302: { description: 'Redirect to the federation', headers: locationSchema }, ...errors(401, 404) },
  }),
  ssoCallback: xRoute({
    method: 'get',
    path: '/sso/callback',
    xEnabledBy: { authMethod: 'sso' },
    xGuard: [publicGuard],
    xRateLimiter: [tokenLimiter('sso')],
    summary: 'Handle SSO callback',
    description:
      'Handles the OIDC redirect URI registered at each federation. Verifies tokens, validates the asserted institution against the connection, signs the user in (creating the account and membership on first sign-in) or links the identity, and redirects to the frontend.',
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
    summary: 'Send SSO recovery link',
    description:
      'Emails a magic link to a browser whose SSO sign-in was rejected because an existing account holds the asserted email or the institution does not verify emails. The link returns to the account page to link the institution identity. Takes no input and consumes the 10-minute browser offer.',
    responses: {
      200: json('Recovery link sent\n\nContains the email address the recovery link was sent to.', z.object({ email: z.string() })),
      ...errors(401, 403),
    },
  }),
});
