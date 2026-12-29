// review:unreviewed

import { createXRoutes, errors, json, jsonBody, xRoute } from '#/core/x-routes';
import { orgGuard, publicGuard, stepUpFactorGuard, tenantGuard, userGuard } from '#/middlewares/guard';
import { ltiKeySetLimiter, ltiLaunchLimiter, ltiLoginLimiter, singlePointsLimiter } from '#/middlewares/rate-limiter/limiters';
import { mockLtiConnectionResponse, mockLtiContextResponse } from '#/modules/auth/auth-mocks';
import {
  listLtiContextsQuerySchema,
  ltiConnectionParamSchema,
  ltiConnectionSchema,
  ltiContextSchema,
  ltiFinishFormSchema,
  ltiHandoffBodySchema,
  ltiHandoffResponseSchema,
  ltiKeySetParamSchema,
  ltiKeySetSchema,
  ltiLaunchFormSchema,
  ltiLoginParamsSchema,
  ltiRegisterQuerySchema,
  updateLtiConnectionBodySchema,
} from '#/modules/auth/flows/lti/lti-schema';
import { ltiRegistrationUrl } from '#/modules/auth/flows/lti/lti-urls';
import { listPageSchema, locationSchema, organizationParamSchema, pageQuerySchema } from '#/schemas';
import { issuedUrlSchema } from '#/schemas/common-schemas';

/** A form post's body, required: an optional body skips validation on a request without a Content-Type. */
const formBody = <T>(schema: T) => ({ content: { 'application/x-www-form-urlencoded': { schema } }, required: true });

const loginDescription =
  "Handles LTI 1.3 OIDC third-party login initiation (via GET or form POST) inside an iframe of the platform; rejects requests outside a frame. Looks up the active LTI connection by issuer and client ID, stores a single-use nonce in frame storage (or platform storage when frame storage is unavailable and the platform specifies a storage target), and redirects to the platform's authorization endpoint. The login page allows framing only from the platform's authorization and recorded page origins; text-only rejection responses allow framing from any origin.";

const loginResponses = {
  200: {
    description: 'Login page\n\nHTML page that stores the launch nonce in frame or platform storage and redirects to the platform.',
  },
  400: { description: 'Login rejected\n\nA parameter exceeds the maximum allowed length.' },
  401: {
    description:
      'Platform unknown\n\nHTML page reporting that no active LTI connection matches the issuer and client ID, or that `login_hint` is missing.',
  },
};

export const authLtiRoutes = createXRoutes(['auth', 'cella'], {
  registerLtiPlatform: xRoute({
    method: 'get',
    path: '/lti/register',
    xEnabledBy: { authMethod: 'lti' },
    xGuard: [publicGuard],
    summary: 'Register LTI platform',
    description:
      'LTI Dynamic Registration endpoint opened in a platform iframe using a single-use registration link from an organization admin. Validates the link, tenant connection quota, and OpenID configuration URL, then consumes the link, fetches the platform configuration, registers the tool, and saves the connection. Rejections before the link is consumed leave it usable; any platform may frame this sessionless page.',
    request: { query: ltiRegisterQuerySchema },
    responses: {
      200: { description: 'Registered\n\nHTML page with a status line that sends the close message to the platform on load.' },
      400: {
        description:
          'Registration rejected\n\nHTML page explaining why the configuration URL, platform, or platform response was rejected, with a close button. A rejected URL leaves the link usable.',
      },
      401: { description: 'Registration link rejected\n\nHTML rejection page: the link was already used, does not exist, or has expired.' },
      403: {
        description:
          'Connection limit reached\n\nHTML rejection page: the tenant has reached its LTI connection quota. Detecting this before consuming the link leaves it usable; hitting the limit under the quota lock consumes the link.',
      },
      409: {
        description:
          "Client ID already registered\n\nHTML rejection page: the platform returned a client ID already used by an existing connection (identified only if owned by the link's tenant).",
      },
    },
  }),
  getLtiKeySet: xRoute({
    method: 'get',
    path: '/lti/connections/{connectionId}/jwks',
    xEnabledBy: { authMethod: 'lti' },
    xGuard: [publicGuard],
    xRateLimiter: [ltiKeySetLimiter],
    summary: 'Get LTI key set',
    description:
      'Returns the public JWKS (`jwks_uri`) registered for an LTI connection, used to verify client assertions signed for that platform. Contains one key normally and two during rotation (with the next key published days ahead and the previous key retained days after). Cached by platforms for up to 5 minutes; returns 404 if the connection has no decryptable key.',
    request: { params: ltiKeySetParamSchema },
    responses: {
      200: {
        ...json('Key set', ltiKeySetSchema, {
          keys: [{ kty: 'RSA', n: 'example-modulus', e: 'AQAB', kid: 'example-key-id', alg: 'RS256', use: 'sig' }],
        }),
        headers: { 'Cache-Control': { description: 'Cache duration for platforms (5 minutes).', schema: { type: 'string' } } },
      },
      ...errors(404),
    },
  }),
  initiateLtiLogin: xRoute({
    method: 'get',
    path: '/lti/login',
    xEnabledBy: { authMethod: 'lti' },
    xGuard: [publicGuard],
    xRateLimiter: [ltiLoginLimiter],
    summary: 'Start LTI launch',
    description: loginDescription,
    request: { query: ltiLoginParamsSchema },
    responses: loginResponses,
  }),
  initiateLtiLoginByPost: xRoute({
    method: 'post',
    path: '/lti/login',
    xEnabledBy: { authMethod: 'lti' },
    xGuard: [publicGuard],
    xRateLimiter: [ltiLoginLimiter],
    summary: 'Start LTI launch by form POST',
    description: `${loginDescription} Exempt from CSRF checks because cross-site form POSTs are required by LTI 1.3.`,
    // The spec specifies the storage frame in the login URL (OIDC Login with Client Side postMessages 0.1, 2.1).
    request: { query: ltiLoginParamsSchema.pick({ lti_storage_target: true }), body: formBody(ltiLoginParamsSchema) },
    responses: loginResponses,
  }),
  receiveLtiLaunch: xRoute({
    method: 'post',
    path: '/lti/launch',
    xEnabledBy: { authMethod: 'lti' },
    xGuard: [publicGuard],
    xRateLimiter: [ltiLaunchLimiter],
    summary: 'Receive LTI launch',
    description:
      'Receives the cross-site LTI 1.3 ID token POST from the platform (exempt from CSRF checks). Returns an HTML page that reads the stored nonce from frame storage or platform storage (accepting messages only from the platform origin) and posts it with the ID token and state to the finish route. Rejects requests outside a frame.',
    request: { body: formBody(ltiLaunchFormSchema) },
    responses: {
      200: {
        description:
          'Launch page\n\nHTML page that retrieves the launch nonce from frame or platform storage and submits a same-origin POST to the finish route.',
      },
      400: { description: 'Launch rejected\n\nA parameter exceeds the maximum allowed length.' },
      401: {
        description: 'Launch rejected\n\nHTML page reporting that the state matches no active LTI connection or that the platform returned an error.',
      },
    },
  }),
  finishLtiLaunch: xRoute({
    method: 'post',
    path: '/lti/finish',
    xEnabledBy: { authMethod: 'lti' },
    xGuard: [publicGuard],
    xRateLimiter: [ltiLaunchLimiter],
    summary: 'Finish LTI launch',
    description:
      "Receives the same-origin POST from the launch page (non-same-origin requests are rejected), validates the ID token per the 1EdTech Security Framework, and consumes the login nonce. Maps the context to a channel (created by the context's first launch, whatever the user's role), finds or creates the user by issuer and user ID, and applies the mapped role; launches without a mapped channel context sign in only existing organization members without adding memberships, roles, or seats. Sets a partitioned browser-key cookie and redirects to the embedded channel page with a single-use handoff code in the URL fragment; rejections return an HTML error page.",
    request: { body: formBody(ltiFinishFormSchema) },
    responses: {
      303: {
        description: 'Launched\n\nRedirects to the embedded channel page with the single-use session handoff code in the URL fragment.',
        headers: locationSchema,
      },
      400: { description: "Launch rejected\n\nThe platform's key set could not be loaded, or a parameter exceeds the maximum allowed length." },
      401: { description: 'Launch invalid\n\nHTML page identifying the failed launch check or reporting that the platform is not connected.' },
      403: {
        description:
          'Launch rejected\n\nHTML page for non-same-origin requests, missing or disallowed deployments, anonymous launches, unmapped roles, test users, unknown users launching without context, archived channels, exhausted organization seats, or tenant channel quotas.',
      },
      404: { description: "Organization not found\n\nHTML page reporting that the connection's tenant has no organization." },
    },
  }),
  redeemLtiHandoff: xRoute({
    method: 'post',
    path: '/lti/~redeem-handoff',
    xEnabledBy: { authMethod: 'lti' },
    xGuard: [publicGuard],
    xRateLimiter: [ltiLaunchLimiter],
    summary: 'Redeem LTI handoff',
    description:
      'Exchanges the single-use handoff code from the embedded launch URL fragment for an embedded session token kept in memory by the client. The code is valid once for 2 minutes, requires the matching partitioned browser-key cookie and an active LTI connection, and returns 401 on replay, browser or site mismatch, or a disabled/deleted connection. System admins outside allowed system-access IP addresses receive 403.',
    request: { body: jsonBody(ltiHandoffBodySchema, { code: 'example-handoff-code' }) },
    responses: {
      200: json('Session token', ltiHandoffResponseSchema, { token: 'example-session-token' }),
      ...errors(401, 403),
    },
  }),
});

/** An organization's LTI connections, for a user who may update the organization. */
export const ltiConnectionRoutes = createXRoutes(['connections', 'cella'], {
  listLtiConnections: xRoute({
    method: 'get',
    path: '/',
    xEnabledBy: { authMethod: 'lti' },
    xGuard: [userGuard, tenantGuard, orgGuard],
    summary: 'Get LTI connections',
    description:
      "Lists LTI platforms registered for the organization's tenant, each with its number of LTI contexts and any issue that stops it from listing members. Requires permission to update the organization.",
    request: { params: organizationParamSchema, query: pageQuerySchema },
    responses: { 200: json('LTI connections', listPageSchema(ltiConnectionSchema), { results: [mockLtiConnectionResponse()], totalSize: 1 }) },
  }),
  createLtiRegistrationLink: xRoute({
    method: 'post',
    path: '/~create-registration-link',
    xEnabledBy: { authMethod: 'lti' },
    xGuard: [userGuard, tenantGuard, orgGuard, stepUpFactorGuard],
    xRateLimiter: [singlePointsLimiter],
    summary: 'Create LTI registration link',
    description:
      "Creates a single-use Dynamic Registration link for registering an LTI platform connection under the organization's tenant, to paste into the platform's registration form. The raw link is returned once and stored only as a hash; the first party to open it completes registration. Requires permission to update the organization.",
    request: { params: organizationParamSchema },
    responses: {
      200: json('Registration link', issuedUrlSchema, {
        url: ltiRegistrationUrl('example-registration-link'),
        expiresAt: '2026-11-18T13:00:00.000Z',
      }),
    },
  }),
  updateLtiConnection: xRoute({
    method: 'patch',
    path: '/{ltiConnectionId}',
    xEnabledBy: { authMethod: 'lti' },
    xGuard: [userGuard, tenantGuard, orgGuard],
    xRateLimiter: [singlePointsLimiter],
    summary: 'Update LTI connection',
    description:
      'Disables or re-enables an LTI connection. While it is disabled, launches from that platform and the sessions they started are rejected, and no members are imported; its contexts, user identities, and memberships are preserved. Re-enabling requires a recent second factor. Requires permission to update the organization.',
    request: { params: ltiConnectionParamSchema, body: jsonBody(updateLtiConnectionBodySchema) },
    responses: { 200: json('LTI connection updated', ltiConnectionSchema) },
  }),
  deleteLtiConnection: xRoute({
    method: 'delete',
    path: '/{ltiConnectionId}',
    xEnabledBy: { authMethod: 'lti' },
    xGuard: [userGuard, tenantGuard, orgGuard],
    xRateLimiter: [singlePointsLimiter],
    summary: 'Delete LTI connection',
    description:
      'Deletes an LTI connection, blocking future launches from that platform and ending all active sessions started by its launches. Existing user identities and memberships are preserved.',
    request: { params: ltiConnectionParamSchema },
    responses: { 204: { description: 'Connection deleted' } },
  }),
});

/** The LTI contexts of an organization's LTI connections, for a user who may update the organization. */
export const ltiContextRoutes = createXRoutes(['connections', 'cella'], {
  listLtiContexts: xRoute({
    method: 'get',
    path: '/',
    xEnabledBy: { authMethod: 'lti' },
    xGuard: [userGuard, tenantGuard, orgGuard],
    summary: 'Get LTI contexts',
    description:
      "Lists LTI contexts for the organization's tenant (or a specific `connectionId` or `channelId`) that map to channels readable by the caller, including the status of each context's last member import. Requires permission to update the organization.",
    request: { params: organizationParamSchema, query: listLtiContextsQuerySchema },
    responses: { 200: json('LTI contexts', listPageSchema(ltiContextSchema), { results: [mockLtiContextResponse()], totalSize: 1 }) },
  }),
});
