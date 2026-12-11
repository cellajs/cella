// review status:unreviewed

import { appConfig } from 'shared';
import { env } from '#/env';
import { ltiNrps, ltiPlatformConfigurationMember } from '#/lib/lti-vocabulary';
import { type LtiReleasableField, ltiReleasableFields } from '#/modules/lti-platform/lti-installations-db';

/** The platform's own LTI routes, as paths under the issuer; the OAuth service serves them beside the provider. */
export const ltiIssuerPaths = {
  configuration: '/lti/openid-configuration',
  registration: '/lti/register',
  authorization: '/lti/authorize',
} as const;

/** The address of one of the platform's LTI routes, under the issuer. */
export const ltiIssuerUrl = (route: keyof typeof ltiIssuerPaths) => `${appConfig.oauthUrl}${ltiIssuerPaths[route]}`;

/** The message types an LTI tool may register for: the platform launches into a resource link and nothing else. */
export const ltiMessageTypes: readonly string[] = ['LtiResourceLinkRequest'];

const ltiFieldClaims = {
  name: ['name', 'given_name', 'family_name'],
  email: ['email'],
  picture: ['picture'],
} as const satisfies Record<LtiReleasableField, readonly string[]>;

/** Every claim a launch can carry about the person: the issuer and subject always, the others once released. */
export const ltiClaimsSupported: readonly string[] = ['iss', 'sub', ...Object.values(ltiFieldClaims).flat()];

/** The platform's OpenID configuration (LTI Dynamic Registration 1.0, section 2.1). */
export const ltiPlatformConfiguration = ({ jwksUri, tokenEndpoint }: { jwksUri: string; tokenEndpoint: string }) => ({
  issuer: appConfig.oauthUrl,
  authorization_endpoint: ltiIssuerUrl('authorization'),
  registration_endpoint: ltiIssuerUrl('registration'),
  jwks_uri: jwksUri,
  token_endpoint: tokenEndpoint,
  // The client assertion's audience. The token endpoint's own address is accepted only at the host the provider sees.
  authorization_server: appConfig.oauthUrl,
  token_endpoint_auth_methods_supported: ['private_key_jwt'],
  token_endpoint_auth_signing_alg_values_supported: ['RS256'],
  // The spec requires `openid`.
  scopes_supported: ['openid', ltiNrps.scope],
  response_types_supported: ['id_token'],
  subject_types_supported: ['public'],
  id_token_signing_alg_values_supported: ['RS256'],
  claims_supported: ltiClaimsSupported,
  [ltiPlatformConfigurationMember]: {
    product_family_code: appConfig.slug,
    version: env.RELEASE_SHA,
    messages_supported: ltiMessageTypes.map((type) => ({ type })),
  },
});

/** The personal fields whose claims an LTI tool asked for: the most an approval may release. */
export const requestedFields = (claims: readonly string[]): LtiReleasableField[] =>
  ltiReleasableFields.filter((field) => ltiFieldClaims[field].some((claim) => claims.includes(claim)));

/** The person's values a launch or member row may send, from the user the API serves: `email` only once proven. */
interface PersonalValues {
  name: string;
  givenName: string | null;
  familyName: string | null;
  email: string | null;
  thumbnailUrl: string | null;
}

const claimValues = {
  name: (person) => person.name,
  given_name: (person) => person.givenName,
  family_name: (person) => person.familyName,
  email: (person) => person.email,
  picture: (person) => person.thumbnailUrl,
} satisfies Record<(typeof ltiFieldClaims)[LtiReleasableField][number], (person: PersonalValues) => string | null>;

/** The personal claims an LTI tool asked for, of released fields only, where the person has a value. */
export const releasedClaims = (released: readonly LtiReleasableField[], asked: readonly string[], person: PersonalValues): Record<string, string> => {
  const claims: Record<string, string> = {};
  for (const field of released) {
    for (const claim of ltiFieldClaims[field]) {
      const value = asked.includes(claim) ? claimValues[claim](person) : null;
      if (value) claims[claim] = value;
    }
  }
  return claims;
};
