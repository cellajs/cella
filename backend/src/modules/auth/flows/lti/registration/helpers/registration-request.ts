// review:unreviewed

import { appConfig } from 'shared';
import { canvasMembers, ltiNrps, ltiToolConfigurationMember } from '#/lib/lti-vocabulary';
import { ltiLinkLabel } from '#/lti.app';
import { ltiKeySetUrl, ltiLaunchUrl, ltiLoginUrl } from '#/modules/auth/flows/lti/lti-urls';

/**
 * The app as an LTI tool in a Dynamic Registration request; its `jwks_uri` serves this connection's keys alone.
 * It asks for a name only while `appConfig.ltiNamedRoles` lists a role, and for an email only with `ltiAsksEmail`.
 * Canvas always gets a privacy level: Canvas's code and documentation disagree on what an absent level means.
 */
export function ltiRegistrationRequest(connectionId: string, productFamilyCode: string) {
  const isCanvas = productFamilyCode === 'canvas';
  const asksName = appConfig.ltiNamedRoles.length > 0;
  const asksEmail = !!appConfig.ltiAsksEmail;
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
      claims: ['iss', 'sub', ...(asksName ? ['name', 'given_name', 'family_name'] : []), ...(asksEmail ? ['email'] : [])],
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
      ...(isCanvas && { [canvasMembers.privacyLevel]: canvasPrivacyLevel(asksName, asksEmail) }),
    },
  };
}

/** Canvas's privacy level for what the app asks of a person. */
function canvasPrivacyLevel(asksName: boolean, asksEmail: boolean) {
  if (asksName) return asksEmail ? 'public' : 'name_only';
  return asksEmail ? 'email_only' : 'anonymous';
}
