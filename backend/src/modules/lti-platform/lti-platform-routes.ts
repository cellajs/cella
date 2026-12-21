// review:unreviewed

import { createXRoutes, errors, json, jsonBody, xRoute } from '#/core/x-routes';
import { ltiNrps } from '#/lib/lti-vocabulary';
import { ltiToolGuard, orgGuard, publicGuard, stepUpFactorGuard, tenantGuard, userGuard } from '#/middlewares/guard';
import { ltiLaunchLimiter, singlePointsLimiter } from '#/middlewares/rate-limiter/limiters';
import { loginInitiationUrl } from '#/modules/lti-platform/helpers/launch-message';
import {
  mockLtiInstallationResponse,
  mockLtiMembershipContainerResponse,
  mockLtiResourceLinkResponse,
} from '#/modules/lti-platform/lti-platform-mocks';
import {
  createLtiResourceLinkBodySchema,
  initiateLtiLoginQuerySchema,
  listLtiChannelTabsQuerySchema,
  listLtiInstallationsQuerySchema,
  listLtiInstallationTabsQuerySchema,
  listLtiMembersQuerySchema,
  ltiInstallationParamSchema,
  ltiInstallationSchema,
  ltiInstallationTabSchema,
  ltiLaunchStartSchema,
  ltiMembershipContainerSchema,
  ltiMembershipsParamSchema,
  ltiResourceLinkParamSchema,
  ltiResourceLinkSchema,
  ltiTabSchema,
  ltiToolRegistrationStartSchema,
  minLtiMembersPage,
  startLtiToolRegistrationBodySchema,
  updateLtiInstallationBodySchema,
  updateLtiResourceLinkBodySchema,
} from '#/modules/lti-platform/lti-platform-schema';
import { listPageSchema, tenantOrgParamSchema } from '#/schemas';

/** An organization's LTI tools, for a user who may update the organization; each decision asks a recent step-up. */
export const ltiPlatformRoutes = createXRoutes(['lti-platform', 'cella'], {
  startLtiToolRegistration: xRoute({
    method: 'post',
    path: '/~start-registration',
    xEnabledBy: { feature: 'ltiPlatform' },
    xGuard: [userGuard, tenantGuard, orgGuard, stepUpFactorGuard],
    xRateLimiter: [singlePointsLimiter],
    summary: 'Start LTI tool registration',
    description:
      "Starts LTI Dynamic Registration and returns the tool's registration URL with the platform configuration URL and a single-use registration token appended. The tool registers privately under the organization's tenant and remains pending until approved by an organization admin. Requires permission to update the organization.",
    request: { params: tenantOrgParamSchema, body: jsonBody(startLtiToolRegistrationBodySchema) },
    responses: {
      200: json('Registration URL', ltiToolRegistrationStartSchema, {
        url: 'https://peer-review.example.com/lti/register?openid_configuration=https%3A%2F%2Fapp.example.com%2Foauth%2Flti%2Fopenid-configuration&registration_token=example-registration-token',
        expiresAt: '2026-11-18T13:00:00.000Z',
      }),
    },
  }),
  listLtiInstallations: xRoute({
    method: 'get',
    path: '/',
    xEnabledBy: { feature: 'ltiPlatform' },
    xGuard: [userGuard, tenantGuard, orgGuard],
    summary: 'Get LTI installations',
    description:
      "Returns all LTI tools installed in the organization's tenant (pending, approved, or disabled) along with their registration details. Requires permission to update the organization.",
    request: { params: tenantOrgParamSchema, query: listLtiInstallationsQuerySchema },
    responses: {
      200: json('LTI installations', listPageSchema(ltiInstallationSchema), { results: [mockLtiInstallationResponse()], totalSize: 1 }),
    },
  }),
  listLtiInstallationTabs: xRoute({
    method: 'get',
    path: '/{ltiInstallationId}/tabs',
    xEnabledBy: { feature: 'ltiPlatform' },
    xGuard: [userGuard, tenantGuard, orgGuard],
    summary: 'Get LTI installation tabs',
    description:
      'Lists all enabled and disabled tabs for an LTI installation in the organization, including their channel, any reason a tab cannot open, and whether the caller can delete it. The tool can read members of channels where its tabs are open. Requires permission to update the organization.',
    request: { params: ltiInstallationParamSchema, query: listLtiInstallationTabsQuerySchema },
    responses: {
      200: json('LTI installation tabs', listPageSchema(ltiInstallationTabSchema), {
        results: [
          {
            id: mockLtiResourceLinkResponse().id,
            channelType: 'organization',
            channelId: mockLtiResourceLinkResponse().channelId,
            channelName: 'Biology department',
            enabled: true,
            audience: 'members',
            refusal: null,
            archived: false,
            isLtiContext: true,
            deletable: true,
          },
        ],
        totalSize: 1,
      }),
    },
  }),
  approveLtiInstallation: xRoute({
    method: 'post',
    path: '/{ltiInstallationId}/~approve',
    xEnabledBy: { feature: 'ltiPlatform' },
    xGuard: [userGuard, tenantGuard, orgGuard, stepUpFactorGuard],
    xRateLimiter: [singlePointsLimiter],
    summary: 'Approve LTI installation',
    description:
      'Approves a pending LTI installation and activates its service account. It starts with no released personal fields, no granted access scopes, and no allowed channel types until updated; disable it later via its service account.',
    request: { params: ltiInstallationParamSchema },
    responses: {
      200: json('Approved installation', ltiInstallationSchema, {
        ...mockLtiInstallationResponse(),
        releasedFields: [],
        grantedScopes: [],
        channelTypes: [],
      }),
      ...errors(409),
    },
  }),
  updateLtiInstallation: xRoute({
    method: 'patch',
    path: '/{ltiInstallationId}',
    xEnabledBy: { feature: 'ltiPlatform' },
    xGuard: [userGuard, tenantGuard, orgGuard, stepUpFactorGuard],
    xRateLimiter: [singlePointsLimiter],
    summary: 'Update LTI installation',
    description:
      "Updates an approved LTI installation's released personal fields, granted access scopes (from those requested by the tool), or allowed channel types. Removing a field, scope, or channel type takes effect immediately: removed fields stop appearing in launches and member reads, tokens carrying removed scopes are rejected, and tabs in disallowed channel types stop opening and reading members. Requires permission to update the organization.",
    request: { params: ltiInstallationParamSchema, body: jsonBody(updateLtiInstallationBodySchema) },
    responses: { 200: json('Updated installation', ltiInstallationSchema), ...errors(409) },
  }),
  deleteLtiInstallation: xRoute({
    method: 'delete',
    path: '/{ltiInstallationId}',
    xEnabledBy: { feature: 'ltiPlatform' },
    xGuard: [userGuard, tenantGuard, orgGuard, stepUpFactorGuard],
    xRateLimiter: [singlePointsLimiter],
    summary: 'Delete LTI installation',
    description:
      'Permanently deletes a pending, approved, or disabled LTI installation (including rejecting a pending tool), along with its registration, service account, channel tabs, and pending launches. Existing tool tokens are immediately rejected, and re-adding the tool requires a new registration. Requires permission to update the organization and recent step-up authentication.',
    request: { params: ltiInstallationParamSchema },
    responses: { 204: { description: 'Installation deleted' } },
  }),
});

/** A channel's tabs of LTI tools, for a user who may update the channel. */
export const ltiTabRoutes = createXRoutes(['lti-platform', 'cella'], {
  listLtiTabs: xRoute({
    method: 'get',
    path: '/',
    xEnabledBy: { feature: 'ltiPlatform' },
    xGuard: [userGuard, tenantGuard, orgGuard],
    summary: 'Get LTI tabs',
    description:
      'Lists LTI tools available or placed as tabs in a channel, including disabled or disallowed tools that already have a tab there, member-read access, any placement or launch restriction, and the resource link state. Returns no results for non-organization channel types that are not LTI contexts. Requires permission to update the channel (rejected for archived channels).',
    request: { params: tenantOrgParamSchema, query: listLtiChannelTabsQuerySchema },
    responses: {
      200: json('LTI tabs', listPageSchema(ltiTabSchema), {
        results: [
          {
            id: mockLtiInstallationResponse().id,
            name: 'Peer review',
            description: mockLtiInstallationResponse().description,
            launchOrigins: mockLtiInstallationResponse().launchOrigins,
            createdAt: mockLtiInstallationResponse().createdAt,
            status: 'active',
            readsMembers: true,
            refusal: null,
            resourceLink: { id: mockLtiResourceLinkResponse().id, enabled: true, audience: 'members' },
          },
        ],
        totalSize: 1,
      }),
    },
  }),
});

/** An organization's resource links: LTI tools placed in its channels, and the launches they start. */
export const ltiResourceLinkRoutes = createXRoutes(['lti-platform', 'cella'], {
  listLtiResourceLinks: xRoute({
    method: 'get',
    path: '/',
    xEnabledBy: { feature: 'ltiPlatform' },
    xGuard: [userGuard, tenantGuard, orgGuard],
    summary: 'Get LTI resource links',
    description:
      "Lists enabled LTI tool tabs in a channel that the caller can open, ordered by default until overridden by the channel's tab order. Member-audience tabs open for channel members and editor-audience tabs open for users with channel update permission; disabled tabs appear in the channel's LTI tabs list. Requires permission to read the channel.",
    request: { params: tenantOrgParamSchema, query: listLtiChannelTabsQuerySchema },
    responses: {
      200: json('LTI resource links', listPageSchema(ltiResourceLinkSchema), { results: [mockLtiResourceLinkResponse()], totalSize: 1 }),
    },
  }),
  createLtiResourceLink: xRoute({
    method: 'post',
    path: '/',
    xEnabledBy: { feature: 'ltiPlatform' },
    xGuard: [userGuard, tenantGuard, orgGuard],
    xRateLimiter: [singlePointsLimiter],
    summary: 'Create LTI resource link',
    description:
      "Places an approved LTI installation from the organization's tenant into a channel as a launchable tab. Each channel supports at most one tab per installation, and non-organization channel types without an LTI context are not eligible. Requires permission to update the channel.",
    request: { params: tenantOrgParamSchema, body: jsonBody(createLtiResourceLinkBodySchema) },
    responses: { 201: json('LTI resource link', ltiResourceLinkSchema), ...errors(409) },
  }),
  updateLtiResourceLink: xRoute({
    method: 'patch',
    path: '/{ltiResourceLinkId}',
    xEnabledBy: { feature: 'ltiPlatform' },
    xGuard: [userGuard, tenantGuard, orgGuard],
    xRateLimiter: [singlePointsLimiter],
    summary: 'Update LTI resource link',
    description:
      "Updates a resource link's audience or enabled state while preserving its ID. Requires permission to update the channel; enabling also requires an active LTI installation allowed in the channel's type.",
    request: { params: ltiResourceLinkParamSchema, body: jsonBody(updateLtiResourceLinkBodySchema) },
    responses: { 200: json('LTI resource link', ltiResourceLinkSchema), ...errors(409) },
  }),
  deleteLtiResourceLink: xRoute({
    method: 'delete',
    path: '/{ltiResourceLinkId}',
    xEnabledBy: { feature: 'ltiPlatform' },
    xGuard: [userGuard, tenantGuard, orgGuard],
    xRateLimiter: [singlePointsLimiter],
    summary: 'Delete LTI resource link',
    description:
      'Permanently deletes an LTI resource link tab and any pending launches. Data stored by the LTI tool under this resource link ID may be lost; disable the tab instead to preserve it. Requires permission to update the channel.',
    request: { params: ltiResourceLinkParamSchema },
    responses: { 204: { description: 'Resource link deleted' } },
  }),
  startLtiLaunch: xRoute({
    method: 'post',
    path: '/{ltiResourceLinkId}/~start-launch',
    xEnabledBy: { feature: 'ltiPlatform' },
    xGuard: [userGuard, tenantGuard, orgGuard],
    xRateLimiter: [singlePointsLimiter],
    summary: 'Start LTI launch',
    description:
      'Creates a single-use, session-bound launch record for the signed-in user and returns the login initiation URL to load in a frame. The launch endpoint re-verifies channel read access, tab audience, and session binding before issuing the ID token. Returns 404 if the user lacks channel read access or audience eligibility, 409 if the tab is disabled, the tool is inactive, or the channel type is disallowed, and 403 if the channel is archived.',
    request: { params: ltiResourceLinkParamSchema },
    responses: {
      200: json('Launch started', ltiLaunchStartSchema, {
        url: `${loginInitiationUrl}?token=example-launch-token`,
        expiresAt: '2026-11-18T13:05:00.000Z',
      }),
      ...errors(409),
    },
  }),
});

/** The page a launch frame loads, outside any session: the launch record in its URL is the proof. */
export const ltiLaunchRoutes = createXRoutes(['lti-platform', 'cella'], {
  initiateLtiLaunchLogin: xRoute({
    method: 'get',
    path: '/~initiate-login',
    xEnabledBy: { feature: 'ltiPlatform' },
    xGuard: [publicGuard],
    xRateLimiter: [ltiLaunchLimiter],
    summary: 'Initiate LTI login',
    description:
      "Returns an HTML page for the launch frame that auto-posts the LTI login initiation (1EdTech Security Framework, section 5.1.1.1) with launch-record hints to the tool's login URL. Loading this page does not consume the launch record; the launch endpoint consumes it.",
    request: { query: initiateLtiLoginQuerySchema },
    responses: {
      200: { description: 'Login initiation\n\nHTML page that posts the login initiation to the LTI tool on load.' },
      401: { description: 'Launch record rejected\n\nPlain error page indicating the launch record was already used, expired, or does not exist.' },
    },
  }),
});

/** Routes an installed LTI tool calls with its own token; each keeps the shape of the LTI service it serves. */
const ltiMemberRouteConfigs = {
  listLtiMembers: xRoute({
    method: 'get',
    path: '/{channelType}/{channelId}',
    xEnabledBy: { feature: 'ltiPlatform' },
    xGuard: [ltiToolGuard, tenantGuard, orgGuard],
    xScope: ltiNrps.accessScope,
    // A token carries the access scope, which an LTI tool asks for by its NRPS name alone.
    security: [{ oauth2: [ltiNrps.scope] }],
    summary: 'Get LTI members',
    description: `Returns channel members in LTI Names and Role Provisioning Services 2.0 (NRPS) format for an installed tool's access token, scoped to the installation's least-privileged visibility and ordered by ID. Each entry includes the launch \`sub\`, LTI roles, and released personal claims; paginate with the \`Link\` header (\`limit\` is a hint of at least ${minLtiMembersPage}, while \`rlid\` filtering and differences links are not supported). Returns 403 if the tool has no open tab in that channel or the channel type is unsupported.`,

    request: { params: ltiMembershipsParamSchema, query: listLtiMembersQuerySchema },
    responses: {
      200: {
        description: 'LTI members',
        headers: { Link: { description: 'Next page URL as `<url>; rel="next"` when more members remain', schema: { type: 'string' } } },
        content: { [ltiNrps.mediaType]: { schema: ltiMembershipContainerSchema, example: mockLtiMembershipContainerResponse() } },
      },
    },
  }),
};

export const ltiMemberRoutes = createXRoutes(['lti-platform', 'cella'], ltiMemberRouteConfigs);
