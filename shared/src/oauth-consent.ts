// review:unreviewed

import { z } from 'zod';

/** The audience a token from this server carries: an organization's MCP server or a tenant's REST API. */
const resourceRefSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('mcp'), tenantId: z.string(), organizationId: z.string() }),
  z.object({ type: z.literal('api'), tenantId: z.string() }),
]);

export type ResourceRef = z.infer<typeof resourceRefSchema>;

/** Why a person's grant does not hold. */
const userGrantRefusalSchema = z.enum(['unknown_user', 'not_a_member', 'app_not_installed', 'unregistered_clients_not_allowed']);

export type UserGrantRefusal = z.infer<typeof userGrantRefusalSchema>;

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
  scopes: z.array(z.string()),
  resource: resourceRefSchema,
  /** Name of the organization the grant reaches; null where the user is not a member or the resource names none. */
  organization: z.string().nullable(),
  user: z.object({ id: z.string(), name: z.string() }),
  /** What the provider is asking for (`login`, `consent`) and why; the page shows the reasons when it refuses. */
  prompt: z.object({ name: z.string(), reasons: z.array(z.string()) }),
  /** Why the consent page must refuse (the grant policy's answer); null when the user may accept. */
  refusal: userGrantRefusalSchema.exclude(['unknown_user']).nullable(),
});

export type ConsentDetails = z.infer<typeof consentDetailsSchema>;
