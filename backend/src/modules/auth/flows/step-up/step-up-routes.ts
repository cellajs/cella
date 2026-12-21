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
      'Returns whether the current session is stepped up for the requested action and which verification methods are available: an enrolled passkey or TOTP, an emailed code, or second-factor enrollment.',
    request: { query: stepUpQuerySchema },
    responses: { 200: json('Step-up state', stepUpStateSchema) },
  }),
  generateStepUpPasskeyChallenge: xRoute({
    method: 'post',
    path: '/generate-step-up-passkey-challenge',
    xEnabledBy: { authMethod: 'passkey' },
    xGuard: [userGuard],
    xRateLimiter: [passkeyChallengeLimiter],
    summary: 'Generate step-up passkey challenge',
    description:
      "Issues a WebAuthn passkey challenge scoped to stepping up the current user's session, listing the user's registered passkeys. Accepted only by the step-up endpoint.",
    responses: { 200: json('Challenge issued', passkeyChallengeSchema) },
  }),
  stepUp: xRoute({
    method: 'post',
    path: '/step-up',
    xGuard: [userGuard],
    xRateLimiter: [stepUpLimiter, tokenLimiter('step-up', { signsIn: false })],
    summary: 'Step up session',
    description:
      'Verifies user presence on the current session using a step-up passkey assertion, an enrolled TOTP code, or an emailed step-up code. The step-up proof remains valid for 10 minutes.',
    request: { body: jsonBody(stepUpBodySchema) },
    responses: { 204: { description: 'Session stepped up' }, ...errors(404) },
  }),
  sendStepUpCode: xRoute({
    method: 'post',
    path: '/send-step-up-code',
    xGuard: [userGuard],
    xRateLimiter: [spamLimiter],
    summary: 'Email step-up code',
    description:
      'Emails a step-up verification code valid for 10 minutes to a user without a passkey or TOTP, or a user replacing a lost factor while MFA is disabled. Accounts without a verified email address cannot request a code.',
    responses: { 204: { description: 'Code sent' }, ...errors(409) },
  }),
});
