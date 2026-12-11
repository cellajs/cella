// review status:unreviewed

import { defineBackendModule } from '#/lib/module';
import { authAccountHandlers } from '#/modules/auth/account/account-handlers';
import { authGeneralHandlers } from '#/modules/auth/core/general/general-handlers';
import { authLtiHandlers, ltiContextHandlers } from '#/modules/auth/flows/lti/lti-handlers';
import { ltiMemberImportQueue } from '#/modules/auth/flows/lti/operations/import-lti-members';
import { rotateLtiConnectionKeys } from '#/modules/auth/flows/lti/operations/rotate-lti-connection-keys';
import { authMagicLinkHandlers } from '#/modules/auth/flows/magic/magic-handlers';
import { authOAuthHandlers } from '#/modules/auth/flows/oauth/oauth-handlers';
import { authPasskeysHandlers } from '#/modules/auth/flows/passkeys/passkeys-handlers';
import { authSsoHandlers } from '#/modules/auth/flows/sso/sso-handlers';
import { authStepUpHandlers } from '#/modules/auth/flows/step-up/step-up-handlers';
import { authTotpsHandlers } from '#/modules/auth/flows/totps/totps-handlers';
import {
  accountSecurityEmail,
  invitationAddressEmail,
  magicLinkEmail,
  oauthVerificationEmail,
  ssoRequiredEmail,
  stepUpEmail,
  welcomeEmailTemplate,
} from '../../../emails';

const ltiProtocolPosts = new Set(['/auth/lti/login', '/auth/lti/launch']);

defineBackendModule({
  name: 'auth',
  maintainer: 'cella',
  packages: ['frontend', 'backend'],
  description: `Endpoints for authentication, supporting sign-in by magic link, passkey (WebAuthn), OAuth (Google,
    Microsoft, GitHub) and institutional SSO through a federation (SURFconext), with TOTP as a second factor. They cover
    sign-up, sign-in, MFA, step-up, email verification and account linking. As an LTI tool the app registers at an LTI
    platform by Dynamic Registration, imports a context's people from a platform built on the template, lists each
    context with how its last import ran for an organization admin, and rotates each connection's key.`,
  // Daily: the steps of a rotation are days apart.
  jobs: [{ name: 'lti.rotate-connection-keys', cron: '40 4 * * *', run: () => rotateLtiConnectionKeys() }],
  routes: [
    { path: '/auth/', app: authGeneralHandlers },
    { path: '/auth/', app: authAccountHandlers },
    { path: '/auth/', app: authMagicLinkHandlers },
    { path: '/auth/', app: authTotpsHandlers },
    { path: '/auth/', app: authPasskeysHandlers },
    { path: '/auth/', app: authOAuthHandlers },
    { path: '/auth/', app: authSsoHandlers },
    { path: '/auth/', app: authLtiHandlers },
    { path: '/auth/', app: authStepUpHandlers },
    { path: '/tenants/:tenantId/organizations/:organizationId/lti-contexts', app: ltiContextHandlers },
  ],
  queues: [ltiMemberImportQueue],
  // A failed sign-in or step-up records `limiter`, `status` and `lockedOut` from its rate limiter (`failureEvent`).
  securityEvents: [
    { type: 'auth.sign_in', kind: 'auth', details: ['authMethod', 'kind', 'embedded', 'limiter', 'status', 'lockedOut'] },
    { type: 'auth.sign_out', kind: 'auth' },
    { type: 'auth.sessions_revoked', kind: 'auth', details: ['reason', 'count'] },
    { type: 'auth.mfa_enabled', kind: 'auth', details: ['factor'] },
    { type: 'auth.mfa_disabled', kind: 'auth', details: ['factor'] },
    { type: 'auth.factor_added', kind: 'auth', details: ['factor'] },
    { type: 'auth.factor_removed', kind: 'auth', details: ['factor'] },
    { type: 'auth.step_up', kind: 'auth', details: ['via', 'limiter', 'status', 'lockedOut'] },
  ],
  // LTI login and launch are cross-site posts by design; a one-use nonce and the value the frame keeps prove them.
  crossSiteRequests: [{ matches: (ctx) => ctx.req.method === 'POST' && ltiProtocolPosts.has(ctx.req.path) }],
  emails: [magicLinkEmail, ssoRequiredEmail, stepUpEmail, oauthVerificationEmail, accountSecurityEmail, invitationAddressEmail, welcomeEmailTemplate],
});
