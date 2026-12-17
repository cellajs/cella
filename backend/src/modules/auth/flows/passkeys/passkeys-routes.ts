// review:unreviewed

import { z } from '@hono/zod-openapi';
import { createXRoutes, errors, json, jsonBody, xRoute } from '#/core/x-routes';
import { publicGuard, stepUpEnrollGuard, stepUpGuard, userGuard } from '#/middlewares/guard';
import { passkeyChallengeLimiter, singlePointsLimiter, tokenLimiter } from '#/middlewares/rate-limiter/limiters';
import { mockPasskeyChallengeResponse, mockPasskeyResponse } from '#/modules/auth/auth-mocks';
import {
  passkeyChallengeBodySchema,
  passkeyChallengeSchema,
  passkeyCreateBodySchema,
  passkeySchema,
  passkeyVerificationBodySchema,
} from '#/modules/auth/flows/passkeys/passkeys-schema';
import { cookieSchema, locationSchema, validIdSchema } from '#/schemas';

export const authPasskeysRoutes = createXRoutes(['auth', 'cella'], {
  generatePasskeyChallenge: xRoute({
    method: 'post',
    path: '/generate-passkey-challenge',
    xEnabledBy: { authMethod: 'passkey' },
    xGuard: [publicGuard],
    xRateLimiter: [passkeyChallengeLimiter],
    summary: 'Generate passkey challenge',
    description: 'Starts the passkey registration or authentication flow by generating a passkey challenge tied to this device.',
    request: { body: jsonBody(passkeyChallengeBodySchema) },
    responses: { 200: json('Challenge generated', passkeyChallengeSchema, mockPasskeyChallengeResponse()), ...errors(401, 404) },
  }),
  createPasskey: xRoute({
    method: 'post',
    path: '/passkeys',
    xEnabledBy: { authMethod: 'passkey' },
    xGuard: [userGuard, stepUpEnrollGuard],
    xRateLimiter: [singlePointsLimiter],
    summary: 'Create passkey',
    description:
      'Register a passkey for passwordless authentication by verifying a signed passkey challenge and linking it to the current user. Multiple passkeys can be created for different devices/browsers.',
    request: { body: jsonBody(passkeyCreateBodySchema) },
    responses: { 201: { ...json('Passkey created', passkeySchema, mockPasskeyResponse()), headers: locationSchema }, ...errors(409) },
  }),
  deletePasskey: xRoute({
    method: 'delete',
    path: '/passkeys/{passkeyId}',
    xGuard: [userGuard, stepUpGuard],
    xRateLimiter: [singlePointsLimiter],
    summary: 'Delete passkey',
    description: 'Delete a passkey by id from the current user.',
    request: { params: z.object({ passkeyId: validIdSchema }) },
    responses: { 204: { description: 'Passkey deleted' } },
  }),
  signInWithPasskey: xRoute({
    method: 'post',
    path: '/sign-in-with-passkey',
    xEnabledBy: { authMethod: 'passkey' },
    xGuard: [publicGuard],
    xRateLimiter: [tokenLimiter('passkey')],
    summary: 'Verify passkey',
    description: 'Validates the signed passkey challenge and completes passkey based authentication.',
    request: { body: jsonBody(passkeyVerificationBodySchema) },
    responses: { 204: { description: 'Passkey verified', headers: z.object({ 'Set-Cookie': cookieSchema }) }, ...errors(401, 403, 404) },
  }),
});
