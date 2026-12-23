// review:unreviewed

import { createXRoutes, errors, json, jsonBody, xRoute } from '#/core/x-routes';
import { stepUpGuard, sysAdminGuard, userGuard } from '#/middlewares/guard';
import { bulkPointsLimiter, singlePointsLimiter } from '#/middlewares/rate-limiter/limiters';
import {
  emailIdParamSchema,
  factorDeletedSchema,
  identitiesDeletedSchema,
  identityIdParamSchema,
  meAuthSchema,
  recoverableFactorParamSchema,
  sessionsRevokedSchema,
  toggleMfaBodySchema,
} from '#/modules/auth/account/account-schema';
import { sessionBaseSchema } from '#/modules/auth/core/sessions/sessions-schema';
import { userSchema } from '#/modules/user/user-schema';
import { batchResponseSchema, idsBodySchema, userIdParamSchema } from '#/schemas';

/** Account security: sign-in methods, sessions, the MFA switch and an administrator's recovery of another account. */
export const authAccountRoutes = createXRoutes(['auth', 'cella'], {
  getMyAuth: xRoute({
    method: 'get',
    path: '/me',
    xGuard: [userGuard],
    xAnonymous: true,
    summary: 'Get auth data',
    description:
      'Returns authentication data for the current user, including sessions, passkeys, TOTP, and institution connections the user can link.',
    responses: { 200: json('Sign-in methods and sessions', meAuthSchema) },
  }),
  revokeMySessions: xRoute({
    method: 'post',
    path: '/sessions/~revoke',
    xGuard: [userGuard],
    xRateLimiter: [bulkPointsLimiter],
    summary: 'Revoke sessions',
    description:
      'Revokes sessions for the current user by ID. Revoked rows remain visible in the sessions list for audit retention. Revoking the current session signs out; revoking other sessions requires a recent step-up verification.',
    request: { body: jsonBody(idsBodySchema()) },
    responses: { 200: json('Sessions revoked', batchResponseSchema(sessionBaseSchema)) },
  }),
  toggleMfa: xRoute({
    method: 'post',
    path: '/~toggle-mfa',
    xGuard: [userGuard, stepUpGuard],
    xRateLimiter: [singlePointsLimiter],
    summary: 'Toggle MFA',
    description: 'Enables or disables multi-factor authentication for the current user. Requires a session stepped up with a passkey or TOTP.',
    request: { body: jsonBody(toggleMfaBodySchema) },
    responses: { 200: json('User', userSchema) },
  }),
  deleteMyIdentity: xRoute({
    method: 'delete',
    path: '/identities/{identityId}',
    xGuard: [userGuard, stepUpGuard],
    xRateLimiter: [singlePointsLimiter],
    summary: 'Remove institution identity',
    description:
      'Removes an institution identity from the current user, preventing it from signing in to the account. Revokes all other sessions for the user and sends a notification email. Returns 204 even if the user does not hold the specified ID.',
    request: { params: identityIdParamSchema },
    responses: { 204: { description: 'Identity removed' } },
  }),
  deleteMyEmail: xRoute({
    method: 'delete',
    path: '/emails/{emailId}',
    xGuard: [userGuard, stepUpGuard],
    xRateLimiter: [singlePointsLimiter],
    summary: 'Remove sign-in email',
    description:
      'Removes a verified secondary email address from the current user, preventing sign-in links sent to it from accessing the account. Revokes all other sessions for the user and sends a notification email. The primary address cannot be removed; returns 204 if the user does not hold the specified ID.',
    request: { params: emailIdParamSchema },
    responses: { 204: { description: 'Email address removed' } },
  }),
  revokeUserSessions: xRoute({
    method: 'delete',
    path: '/users/{userId}/sessions',
    xGuard: [userGuard, sysAdminGuard],
    xRateLimiter: [singlePointsLimiter],
    summary: 'Revoke all user sessions',
    description:
      'Revokes all sessions and consented OAuth apps for a locked-out or compromised user, closes active streams, and sends a notification email. Revoked rows remain in the sessions list for audit retention. Requires a system administrator with a second factor verified on this session; cannot target yourself or another system administrator.',
    request: { params: userIdParamSchema },
    responses: { 200: json('Sessions revoked', sessionsRevokedSchema), ...errors(404) },
  }),
  deleteUserFactor: xRoute({
    method: 'delete',
    path: '/users/{userId}/factors/{factor}',
    xGuard: [userGuard, sysAdminGuard],
    xRateLimiter: [singlePointsLimiter],
    summary: "Remove user's lost factor",
    description:
      'Removes all passkeys or the TOTP authenticator app for a user who lost access to them, disabling MFA if no required second factor remains, and emails the user. Requires a system administrator with a second factor verified on this session; cannot target yourself or another system administrator.',
    request: { params: recoverableFactorParamSchema },
    responses: { 200: json('Factor removed', factorDeletedSchema), ...errors(404) },
  }),
  deleteUserIdentities: xRoute({
    method: 'delete',
    path: '/users/{userId}/identities',
    xGuard: [userGuard, sysAdminGuard],
    xRateLimiter: [singlePointsLimiter],
    summary: "Remove user's identities",
    description:
      'Removes all institution identities and secondary email addresses for a compromised user, revokes all their sessions, and sends a notification email. Requires a system administrator with a second factor verified on this session; cannot target yourself or another system administrator.',
    request: { params: userIdParamSchema },
    responses: { 200: json('Identities removed', identitiesDeletedSchema), ...errors(404) },
  }),
});
