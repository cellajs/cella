// review status:unreviewed

import { z } from '@hono/zod-openapi';
import { createXRoutes, errors, json, jsonBody, xRoute } from '#/core/x-routes';
import { publicGuard, stepUpEnrollGuard, stepUpGuard, userGuard } from '#/middlewares/guard';
import { singlePointsLimiter, totpVerificationLimiter } from '#/middlewares/rate-limiter/limiters';
import { mockTotpKeyResponse } from '#/modules/auth/auth-mocks';
import { totpCodeBodySchema } from '#/modules/auth/flows/totps/totps-schema';
import { cookieSchema } from '#/schemas';

export const authTotpsRoutes = createXRoutes(['auth', 'cella'], {
  generateTotpKey: xRoute({
    method: 'post',
    path: '/generate-totp-key',
    xEnabledBy: { authMethod: 'totp' },
    xGuard: [userGuard, stepUpEnrollGuard],
    xRateLimiter: [singlePointsLimiter],
    summary: 'Generate TOTP key',
    description: 'Generates a new TOTP key for current user and returns a provisioning URI and Base32 manual key.',
    responses: { 200: json('TOTP key generated', z.object({ totpUri: z.string(), manualKey: z.string() }), mockTotpKeyResponse()), ...errors(409) },
  }),
  createTotp: xRoute({
    method: 'post',
    path: '/totp',
    xEnabledBy: { authMethod: 'totp' },
    xGuard: [userGuard, stepUpEnrollGuard],
    xRateLimiter: [singlePointsLimiter],
    summary: 'Set TOTP',
    description:
      'Confirms TOTP setup by verifying a code from the authenticator app for the first time. On success, TOTP is registered for current user.',
    request: { body: jsonBody(totpCodeBodySchema) },
    responses: { 201: { description: 'TOTP created' }, ...errors(409) },
  }),
  deleteTotp: xRoute({
    method: 'delete',
    path: '/totp',
    xGuard: [userGuard, stepUpGuard],
    xRateLimiter: [singlePointsLimiter],
    summary: 'Delete TOTP',
    description: "Delete the current user's authenticator app (TOTP).",
    responses: { 204: { description: 'TOTP deleted' } },
  }),
  signInWithTotp: xRoute({
    method: 'post',
    path: '/sign-in-with-totp',
    xEnabledBy: { authMethod: 'totp' },
    xGuard: [publicGuard],
    xRateLimiter: [totpVerificationLimiter],
    summary: 'Verify TOTP',
    description: 'Validates the TOTP code and completes TOTP based authentication.',
    request: { body: jsonBody(totpCodeBodySchema) },
    responses: { 204: { description: 'TOTP verified', headers: z.object({ 'Set-Cookie': cookieSchema }) }, ...errors(401, 403, 404) },
  }),
});
