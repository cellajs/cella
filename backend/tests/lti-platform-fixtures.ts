// review:unreviewed

import { ltiNrps } from '#/lib/lti-vocabulary';

/** A learning platform's responses to the LTI tool, after the platform's own source, which each builder cites. */
export interface PlatformFixture {
  configurationUrl: string;
  configuration: Record<string, unknown> & { issuer: string; registration_endpoint: string; token_endpoint: string };
  registration: Record<string, unknown>;
  /** Where a course's members are, as a launch's NRPS claim specifies it. */
  membershipsUrl: (courseId: string) => string;
}

const nrpsHeaders = { 'Content-Type': ltiNrps.mediaType };

/**
 * Instructure's hosted Canvas, after canvas-lms `SecurityController#openid_configuration` and `Lti::Oidc.auth_domain`.
 * Its registration response follows `DynamicRegistrationController#render_registration`.
 */
export const canvasPlatform = (schoolHost: string, clientId: string): PlatformFixture => {
  const issuer = 'https://canvas.instructure.com';
  const sso = 'sso.canvaslms.com';
  return {
    configurationUrl: `${issuer}/api/lti/security/openid-configuration`,
    configuration: {
      issuer,
      authorization_endpoint: `https://${sso}/api/lti/authorize_redirect`,
      registration_endpoint: `https://${sso}/api/lti/registrations`,
      jwks_uri: `https://${sso}/api/lti/security/jwks`,
      token_endpoint: `https://${sso}/login/oauth2/token`,
      token_endpoint_auth_methods_supported: ['private_key_jwt'],
      token_endpoint_auth_signing_alg_values_supported: ['RS256'],
      scopes_supported: ['openid', ltiNrps.scope],
      response_types_supported: ['id_token'],
      id_token_signing_alg_values_supported: ['RS256'],
      claims_supported: ['sub', 'picture', 'email', 'name', 'given_name', 'family_name', 'locale'],
      subject_types_supported: ['public'],
      authorization_server: sso,
      'https://purl.imsglobal.org/spec/lti-platform-configuration': {
        product_family_code: 'canvas',
        version: 'OpenSource',
        messages_supported: [{ type: 'LtiResourceLinkRequest' }],
        'https://canvas.instructure.com/lti/account_domain': schoolHost,
      },
    },
    registration: {
      client_id: clientId,
      scope: `${ltiNrps.scope} openid`,
      'https://purl.imsglobal.org/spec/lti-tool-configuration': {
        domain: 'tool.example.com',
        'https://canvas.instructure.com/lti/registration_config_url': `https://${sso}/api/lti/registrations/123/view`,
      },
      registration_client_uri: `https://${sso}/api/lti/registrations/123`,
      deployment_id: '1:abc123def456',
    },
    membershipsUrl: (courseId) => `https://${schoolHost}/api/lti/courses/${courseId}/names_and_roles`,
  };
};

/** One page of Canvas's member list, after the canvas-lms docs (names_and_role, API pagination). */
export const canvasMemberPage = (url: URL, members: Record<string, unknown>[], next?: string) => {
  const page = (number: number) => `${url.origin}${url.pathname}?page=${number}&per_page=50`;
  const links = [`<${url.href}>; rel="current"`, ...(next ? [`<${next}>; rel="next"`] : []), `<${page(1)}>; rel="first"`, `<${page(2)}>; rel="last"`];
  const container = {
    id: url.href,
    context: { id: '4dde05e8ca1973bcca9bffc13e1548820eee93a3', label: 'CS-101', title: 'Computer Science 101' },
    members,
  };
  return Response.json(container, { headers: { ...nrpsHeaders, Link: links.join(',') } });
};

/** A member as Canvas's example lists one. */
export const canvasMember = (userId: string, name: string) => ({
  status: 'Active',
  name,
  picture: 'https://example.instructure.com/images/messages/avatar-50.png',
  given_name: name.split(' ')[0],
  family_name: name.split(' ')[1],
  email: `${name.split(' ')[0].toLowerCase()}@school.edu`,
  lis_person_sourcedid: '1238.8763.00',
  lti11_legacy_user_id: '668321b6b1e46c5da1e3d1a0a42b1b4e06bd5ed7',
  user_id: userId,
  roles: ['http://purl.imsglobal.org/vocab/lis/v2/membership#Instructor', 'http://purl.imsglobal.org/vocab/lis/v2/membership#ContentDeveloper'],
});

/**
 * A Moodle site, after mod/lti/openid-configuration.php and ltiservice_memberships `contextmemberships`.
 * Its configuration specifies no `authorization_server`: an assertion identifies the token endpoint.
 */
export const moodlePlatform = (host: string, clientId: string): PlatformFixture => ({
  configurationUrl: `https://${host}/mod/lti/openid-configuration.php`,
  configuration: {
    issuer: `https://${host}`,
    token_endpoint: `https://${host}/mod/lti/token.php`,
    token_endpoint_auth_methods_supported: ['private_key_jwt'],
    token_endpoint_auth_signing_alg_values_supported: ['RS256'],
    jwks_uri: `https://${host}/mod/lti/certs.php`,
    authorization_endpoint: `https://${host}/mod/lti/auth.php`,
    registration_endpoint: `https://${host}/mod/lti/openid-registration.php`,
    scopes_supported: [ltiNrps.scope, 'openid'],
    response_types_supported: ['id_token'],
    subject_types_supported: ['public', 'pairwise'],
    id_token_signing_alg_values_supported: ['RS256'],
    claims_supported: ['sub', 'iss', 'name', 'given_name', 'family_name', 'email'],
    'https://purl.imsglobal.org/spec/lti-platform-configuration': {
      product_family_code: 'moodle',
      version: '4.5',
      messages_supported: [{ type: 'LtiResourceLinkRequest' }, { type: 'LtiDeepLinkingRequest', placements: ['ContentArea'] }],
    },
  },
  registration: { client_id: clientId, 'https://purl.imsglobal.org/spec/lti-tool-configuration': { deployment_id: '1' } },
  membershipsUrl: (courseId) => `https://${host}/mod/lti/services.php/CourseSection/${courseId}/bindings/1/memberships`,
});

/** One page of Moodle's member list, after ltiservice_memberships `users_to_json`. */
export const moodleMemberPage = (url: URL, members: Record<string, unknown>[], nextFrom?: number) => {
  const nextUrl = nextFrom !== undefined && `${url.origin}${url.pathname}?limit=50&from=${nextFrom}`;
  const container = { id: `${url.origin}${url.pathname}`, context: { id: '2', label: 'BIO101', title: 'Introduction to biology' }, members };
  return Response.json(container, { headers: { ...nrpsHeaders, ...(nextUrl && { Link: `<${nextUrl}>; rel="next"` }) } });
};

/** A member as Moodle's `users_to_json` lists one, with the user's id number as its sourced id. */
export const moodleMember = (userId: string, name: string, roles: string[]) => ({
  status: 'Active',
  user_id: userId,
  name,
  given_name: name.split(' ')[0],
  family_name: name.split(' ')[1],
  email: '',
  lis_person_sourcedid: `S${userId}`,
  roles,
});
