// review:unreviewed

import { z } from 'zod';

/** Why a person's grant does not hold. */
const userGrantRejectionSchema = z.enum(['unknown_user', 'not_a_member', 'app_not_installed', 'unregistered_clients_not_allowed']);

export type UserGrantRejection = z.infer<typeof userGrantRejectionSchema>;

/**
 * Where an OAuth client comes from: its client id metadata document (`cimd`), an `oauth_clients` row (`registered`),
 * a service account (`service`) or an approved LTI installation's registration (`lti`).
 */
export const oauthClientKinds = ['cimd', 'registered', 'service', 'lti'] as const;

export type OAuthClientKind = (typeof oauthClientKinds)[number];

/** What the authorization server's interaction route reports about a pending consent to a signed-in user. */
export const consentDetailsSchema = z.object({
  /** Only a person consents: a service account or an LTI tool never reaches the page. */
  client: z.object({
    id: z.string(),
    name: z.string(),
    logoUri: z.string().nullable(),
    kind: z.enum(oauthClientKinds).extract(['cimd', 'registered']),
  }),
  /** The redirect URI's host, or the URI for an app's own scheme, shown because a client's name proves nothing. */
  redirectHost: z.string(),
  /** Whether the redirect URI is an `http` loopback address, which any program on the user's computer can listen on. */
  loopback: z.boolean(),
  scopes: z.array(z.string()),
  /** Name of the organization the grant reaches; null when the user is not a member or the resource specifies none. */
  organization: z.string().nullable(),
  user: z.object({ name: z.string() }),
  /** Reason the consent page must reject (grant policy decision); null when the user may accept. */
  rejection: userGrantRejectionSchema.exclude(['unknown_user']).nullable(),
});

export type ConsentDetails = z.infer<typeof consentDetailsSchema>;
