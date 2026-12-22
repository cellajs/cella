// review:unreviewed

import { appConfig } from 'shared';
import { canvasMembers, ltiNrps, ltiToolConfigurationMember } from '#/lib/lti-vocabulary';
import { ltiLinkLabel } from '#/modules/auth/flows/lti/lti-link-label.app';

const ltiLoginUrl = () => `${appConfig.apiAuthUrl}/lti/login`;

/** Where a platform posts a launch: the one `redirect_uri` the app registers. */
export const ltiLaunchUrl = () => `${appConfig.apiAuthUrl}/lti/launch`;

/** The URL of one LTI connection's key set, which verifies its client assertions. */
export const ltiKeySetUrl = (connectionId: string) => `${appConfig.apiAuthUrl}/lti/connections/${connectionId}/jwks`;

/**
 * The app as an LTI tool in a Dynamic Registration request; its `jwks_uri` serves this connection's keys alone.
 * Canvas always gets a privacy level: Canvas's code and documentation disagree on what an absent level means.
 */
export const ltiRegistrationRequest = (connectionId: string, productFamilyCode: string) => {
  const isCanvas = productFamilyCode === 'canvas';
  return {
    application_type: 'web',
    grant_types: ['client_credentials', 'implicit'],
    response_types: ['id_token'],
    token_endpoint_auth_method: 'private_key_jwt',
    client_name: appConfig.name,
    client_uri: appConfig.frontendUrl,
    logo_uri: `${appConfig.frontendUrl}/favicon.svg`,
    initiate_login_uri: ltiLoginUrl(),
    redirect_uris: [ltiLaunchUrl()],
    jwks_uri: ltiKeySetUrl(connectionId),
    scope: ltiNrps.scope,
    [ltiToolConfigurationMember]: {
      domain: new URL(appConfig.apiUrl).host,
      target_link_uri: ltiLaunchUrl(),
      claims: ['iss', 'sub', 'name', 'given_name', 'family_name', ...(appConfig.ltiAsksEmail ? ['email'] : [])],
      messages: [
        {
          type: 'LtiResourceLinkRequest',
          label: ltiLinkLabel(),
          ...(isCanvas && {
            placements: ['course_navigation'],
            [canvasMembers.courseTabDefaultEnabled]: false,
            [canvasMembers.visibility]: 'members',
          }),
        },
      ],
      ...(isCanvas && { [canvasMembers.privacyLevel]: appConfig.ltiAsksEmail ? 'public' : 'name_only' }),
    },
  };
};
