// review status:unreviewed

import { createXRoutes, errors, json, jsonBody, xRoute } from '#/core/x-routes';
import { stepUpGuard, sysAdminGuard, userGuard } from '#/middlewares/guard';
import { bulkPointsLimiter, singlePointsLimiter } from '#/middlewares/rate-limiter/limiters';
import {
  emailIdParamSchema,
  factorRemovedSchema,
  identitiesRemovedSchema,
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
    description: 'Returns authentication related data of current user, including sessions, passkeys, TOTP and the enabled sign-in providers.',
    responses: { 200: json('Sign-in methods and sessions', meAuthSchema) },
  }),
  revokeMySessions: xRoute({
    method: 'post',
    path: '/sessions/~revoke',
    xGuard: [userGuard],
    xRateLimiter: [bulkPointsLimiter],
    summary: 'Revoke sessions',
    description:
      'Revokes sessions of the current user by id. The rows stay for the audit trail and the sessions list shows them as revoked for the retention period. Revoking the current session signs out; revoking any other needs a recent proof of presence on this session (step-up).',
    request: { body: jsonBody(idsBodySchema()) },
    responses: { 200: json('Sessions were revoked', batchResponseSchema(sessionBaseSchema)) },
  }),
  toggleMfa: xRoute({
    method: 'post',
    path: '/~toggle-mfa',
    xGuard: [userGuard, stepUpGuard],
    xRateLimiter: [singlePointsLimiter],
    summary: 'Toggle MFA',
    description: 'Enable or disable multifactor authentication for the current user. Needs a session stepped up with a passkey or TOTP.',
    request: { body: jsonBody(toggleMfaBodySchema) },
    responses: { 200: json('User', userSchema) },
  }),
  removeMyIdentity: xRoute({
    method: 'delete',
    path: '/identities/{identityId}',
    xGuard: [userGuard, stepUpGuard],
    xRateLimiter: [singlePointsLimiter],
    summary: 'Disconnect a provider or institution account',
    description:
      'Disconnects a provider or institution account from the current user: it no longer signs in to the account. Every other session of the user ends, and the user is emailed. An id the user does not hold answers 204 too.',
    request: { params: identityIdParamSchema },
    responses: { 204: { description: 'Account disconnected' } },
  }),
  removeMyEmail: xRoute({
    method: 'delete',
    path: '/emails/{emailId}',
    xGuard: [userGuard, stepUpGuard],
    xRateLimiter: [singlePointsLimiter],
    summary: 'Remove a sign-in address',
    description:
      'Removes a proven address besides the primary from the current user: a sign-in link to it no longer reaches the account. Every other session of the user ends, and the user is emailed. The primary address stays, and an id the user does not hold answers 204 too.',
    request: { params: emailIdParamSchema },
    responses: { 204: { description: 'Address removed' } },
  }),
  revokeUserSessions: xRoute({
    method: 'delete',
    path: '/users/{userId}/sessions',
    xGuard: [userGuard, sysAdminGuard],
    xRateLimiter: [singlePointsLimiter],
    summary: 'Sign a user out everywhere',
    description:
      'Ends every session of the user and every app they consented to, for a person locked out or whose account is compromised. The rows stay revoked for their sessions list, every stream they hold closes, and the person is emailed. For system administrators with a second factor proven on this session; not for their own account, nor for another system administrator.',
    request: { params: userIdParamSchema },
    responses: { 200: json('Sessions ended', sessionsRevokedSchema), ...errors(404) },
  }),
  removeUserFactor: xRoute({
    method: 'delete',
    path: '/users/{userId}/factors/{factor}',
    xGuard: [userGuard, sysAdminGuard],
    xRateLimiter: [singlePointsLimiter],
    summary: "Remove a user's lost factor",
    description:
      'Removes every passkey, or the authenticator app, of the user, for a person who lost them. When MFA is on and a required method is now gone, MFA turns off. The person is emailed about the removal, and about MFA when it turned off. For system administrators with a second factor proven on this session; not for their own account, nor for another system administrator.',
    request: { params: recoverableFactorParamSchema },
    responses: { 200: json('Factor removed', factorRemovedSchema), ...errors(404) },
  }),
  removeUserIdentities: xRoute({
    method: 'delete',
    path: '/users/{userId}/identities',
    xGuard: [userGuard, sysAdminGuard],
    xRateLimiter: [singlePointsLimiter],
    summary: "Remove a user's connected accounts",
    description:
      'Disconnects every provider and institution account of the user and removes every address besides their primary, for an account someone else got into: either may be theirs. Every session of the user ends as well, and the person is emailed. For system administrators with a second factor proven on this session; not for their own account, nor for another system administrator.',
    request: { params: userIdParamSchema },
    responses: { 200: json('Connected accounts removed', identitiesRemovedSchema), ...errors(404) },
  }),
});
