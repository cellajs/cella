// review:unreviewed

import { createXRoutes, errors, json, jsonBody, xRoute } from '#/core/x-routes';
import { userGuard } from '#/middlewares/guard';
import { passkeyChallengeLimiter, spamLimiter, stepUpLimiter, tokenLimiter } from '#/middlewares/rate-limiter/limiters';
import { passkeyChallengeSchema } from '#/modules/auth/flows/passkeys/passkeys-schema';
import { stepUpBodySchema, stepUpQuerySchema, stepUpStateSchema } from '#/modules/auth/flows/step-up/step-up-schema';

export const authStepUpRoutes = createXRoutes(['auth', 'cella'], {
  getStepUp: xRoute({
    method: 'get',
    path: '/step-up',
    xGuard: [userGuard],
    xAnonymous: true,
    summary: 'Get step-up state',
    description:
      'Whether this session stands stepped up for a kind of action, and what the user can offer to step up: a passkey or TOTP they hold, an emailed code, or setting up a second factor.',
    request: { query: stepUpQuerySchema },
    responses: { 200: json('Step-up state', stepUpStateSchema) },
  }),
  generateStepUpPasskeyChallenge: xRoute({
    method: 'post',
    path: '/generate-step-up-passkey-challenge',
    xEnabledBy: { authMethod: 'passkey' },
    xGuard: [userGuard],
    xRateLimiter: [passkeyChallengeLimiter],
    summary: 'Get a step-up passkey challenge',
    description:
      "Issues a passkey challenge for a step-up of this session, tied to the current user, with the user's passkeys to offer. Only a step-up answers it.",
    responses: { 200: json('Challenge issued', passkeyChallengeSchema) },
  }),
  stepUp: xRoute({
    method: 'post',
    path: '/step-up',
    xGuard: [userGuard],
    xRateLimiter: [stepUpLimiter, tokenLimiter('step-up', { signsIn: false })],
    summary: 'Step up',
    description:
      'Proves the user is present on this session with a passkey assertion (to a step-up passkey challenge), a TOTP code of a factor they hold, or the code a step-up email carried. The proof counts for ten minutes.',
    request: { body: jsonBody(stepUpBodySchema) },
    responses: { 204: { description: 'Session stepped up' }, ...errors(404) },
  }),
  sendStepUpCode: xRoute({
    method: 'post',
    path: '/send-step-up-code',
    xGuard: [userGuard],
    xRateLimiter: [spamLimiter],
    summary: 'Email a step-up code',
    description:
      'For a user without a passkey or TOTP, or one replacing a lost factor while MFA is off: emails a code that steps up this session when entered within ten minutes. An account without a proven address is offered no code.',
    responses: { 204: { description: 'Code sent' }, ...errors(409) },
  }),
});
