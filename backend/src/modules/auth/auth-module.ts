// review:unreviewed

import { defineBackendModule } from '#/lib/module';
import { authAccountHandlers } from '#/modules/auth/account/account-handlers';
import { authGeneralHandlers } from '#/modules/auth/core/general/general-handlers';
import '#/modules/auth/core/sessions/session-listeners';
import { rotateLtiConnectionKeys } from '#/modules/auth/flows/lti/connections/operations/rotate-lti-connection-keys';
import { authLtiHandlers, ltiConnectionHandlers, ltiContextHandlers } from '#/modules/auth/flows/lti/lti-handlers';
import { ltiMemberImportQueue } from '#/modules/auth/flows/lti/roster/operations/import-lti-members';
import { authMagicLinkHandlers } from '#/modules/auth/flows/magic/magic-handlers';
import { authPasskeysHandlers } from '#/modules/auth/flows/passkeys/passkeys-handlers';
import { authSsoHandlers } from '#/modules/auth/flows/sso/sso-handlers';
import { authStepUpHandlers } from '#/modules/auth/flows/step-up/step-up-handlers';
import { authTotpsHandlers } from '#/modules/auth/flows/totps/totps-handlers';
import { reencryptStoredValues } from '#/modules/auth/reencrypt-stored-values';
import { accountSecurityEmail, invitationAddressEmail, magicLinkEmail, ssoRequiredEmail, stepUpEmail } from '../../../emails';

const ltiProtocolPosts = new Set(['/auth/lti/login', '/auth/lti/launch']);

defineBackendModule({
  name: 'auth',
  maintainer: 'cella',
  packages: ['frontend', 'backend'],
  description: `Authentication endpoints for sign-up, sign-in, MFA (TOTP), step-up verification, and account linking,
    supporting magic links, passkeys (WebAuthn), and federated institutional SSO (such as SURFconext). Also includes
    LTI tool endpoints for Dynamic Registration, context member imports, import status listing, and connection key
    rotation.`,
  jobs: [
    // Daily: the steps of a rotation are days apart.
    { name: 'lti.rotate-connection-keys', cron: '40 4 * * *', run: () => rotateLtiConnectionKeys() },
    // Hourly: an operator waits for its log line before dropping an older data key.
    { name: 'data-keys.rewrite', cron: '20 * * * *', run: () => reencryptStoredValues() },
  ],
  routes: [
    { path: '/auth/', app: authGeneralHandlers },
    { path: '/auth/', app: authAccountHandlers },
    { path: '/auth/', app: authMagicLinkHandlers },
    { path: '/auth/', app: authPasskeysHandlers },
    { path: '/auth/', app: authTotpsHandlers },
    { path: '/auth/', app: authStepUpHandlers },
    { path: '/auth/', app: authSsoHandlers },
    { path: '/auth/', app: authLtiHandlers },
    { path: '/organizations/:organizationId/lti-connections', app: ltiConnectionHandlers },
    { path: '/organizations/:organizationId/lti-contexts', app: ltiContextHandlers },
  ],
  queues: [ltiMemberImportQueue],
  // A failed sign-in or step-up records `limiter`, `status` and `lockedOut` from its rate limiter (`failureEvent`).
  acts: [
    { type: 'auth.sign_in', kind: 'auth', details: ['authMethod', 'kind', 'embedded', 'preload', 'limiter', 'status', 'lockedOut'] },
    { type: 'auth.sign_out', kind: 'auth' },
    { type: 'auth.sessions_revoked', kind: 'auth', details: ['reason', 'count'] },
    { type: 'auth.mfa_enabled', kind: 'auth', details: ['factor'] },
    { type: 'auth.mfa_disabled', kind: 'auth', details: ['factor'] },
    { type: 'auth.factor_added', kind: 'auth', details: ['factor'] },
    { type: 'auth.factor_removed', kind: 'auth', details: ['factor'] },
    { type: 'auth.step_up', kind: 'auth', details: ['via', 'limiter', 'status', 'lockedOut'] },
  ],
  // LTI login and launch are cross-site POSTs verified by a one-use nonce and frame state.
  crossSiteRequests: [{ matches: (ctx) => ctx.req.method === 'POST' && ltiProtocolPosts.has(ctx.req.path) }],
  emails: [magicLinkEmail, ssoRequiredEmail, stepUpEmail, accountSecurityEmail, invitationAddressEmail],
});
