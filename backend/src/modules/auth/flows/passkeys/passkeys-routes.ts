// review:unreviewed

import { z } from '@hono/zod-openapi';
import { createXRoutes, errors, json, jsonBody, xRoute } from '#/core/x-routes';
import { publicGuard, stepUpEnrollGuard, stepUpGuard, userGuard } from '#/middlewares/guard';
import { passkeyChallengeLimiter, singlePointsLimiter, tokenLimiter } from '#/middlewares/rate-limiter/limiters';
import {
  createPasskeyBodySchema,
  issuePasskeyChallengeBodySchema,
  passkeyChallengeSchema,
  passkeySchema,
  signInWithPasskeyBodySchema,
} from '#/modules/auth/flows/passkeys/passkeys-schema';
import { cookieSchema, locationSchema, validIdSchema } from '#/schemas';

export const authPasskeysRoutes = createXRoutes(['auth', 'cella'], {
  issuePasskeyChallenge: xRoute({
    method: 'post',
    path: '/issue-passkey-challenge',
    xEnabledBy: { authMethod: 'passkey' },
    xGuard: [publicGuard],
    xRateLimiter: [passkeyChallengeLimiter],
    summary: 'Issue passkey challenge',
    description: 'Issues a WebAuthn passkey challenge tied to the current device to start passkey registration or authentication.',
    request: { body: jsonBody(issuePasskeyChallengeBodySchema) },
    responses: { 200: json('Challenge issued', passkeyChallengeSchema), ...errors(401, 404) },
  }),
  createPasskey: xRoute({
    method: 'post',
    path: '/passkeys',
    xEnabledBy: { authMethod: 'passkey' },
    xGuard: [userGuard, stepUpEnrollGuard],
    xRateLimiter: [singlePointsLimiter],
    summary: 'Create passkey',
    description:
      'Registers a passkey for passwordless authentication by verifying a signed challenge and linking it to the current user. Users can register multiple passkeys across devices and browsers.',
    request: { body: jsonBody(createPasskeyBodySchema) },
    responses: { 201: { ...json('Passkey created', passkeySchema), headers: locationSchema }, ...errors(409) },
  }),
  deletePasskey: xRoute({
    method: 'delete',
    path: '/passkeys/{passkeyId}',
    xGuard: [userGuard, stepUpGuard],
    xRateLimiter: [singlePointsLimiter],
    summary: 'Delete passkey',
    description: 'Deletes a passkey by ID from the current user.',
    request: { params: z.object({ passkeyId: validIdSchema }) },
    responses: { 204: { description: 'Passkey deleted' } },
  }),
  signInWithPasskey: xRoute({
    method: 'post',
    path: '/sign-in-with-passkey',
    xEnabledBy: { authMethod: 'passkey' },
    xGuard: [publicGuard],
    xRateLimiter: [tokenLimiter('passkey')],
    summary: 'Sign in with passkey',
    description: 'Validates the signed passkey challenge and completes passkey-based authentication.',
    request: { body: jsonBody(signInWithPasskeyBodySchema) },
    responses: { 204: { description: 'Signed in', headers: z.object({ 'Set-Cookie': cookieSchema }) }, ...errors(401, 403, 404) },
  }),
});
