// review status:unreviewed

/** The audience a token from this server carries: an organization's MCP server or a tenant's REST API. */
export type ResourceRef = { type: 'mcp'; tenantId: string; organizationId: string } | { type: 'api'; tenantId: string };

/** Why a person's grant does not hold. */
export type UserGrantRefusal = 'unknown_user' | 'not_a_member' | 'app_not_installed' | 'unregistered_clients_not_allowed';

/**
 * Where an OAuth client comes from: its client id metadata document (`cimd`), an `oauth_clients` row (`registered`),
 * a service account (`service`) or an approved LTI installation's registration (`lti`).
 */
export const oauthClientKinds = ['cimd', 'registered', 'service', 'lti'] as const;

export type OAuthClientKind = (typeof oauthClientKinds)[number];

/** What the authorization server's interaction route reports about a pending consent to a signed-in user. */
export interface ConsentDetails {
  /** Only a person consents: a service account or an LTI tool never reaches the page. */
  client: { id: string; name: string; logoUri: string | null; kind: Extract<OAuthClientKind, 'cimd' | 'registered'> };
  /** The redirect URI's host, or the URI for an app's own scheme, shown because a client's name proves nothing. */
  redirectHost: string;
  scopes: string[];
  resource: ResourceRef;
  /** Name of the organization the grant reaches; null where the user is not a member or the resource names none. */
  organization: string | null;
  user: { id: string; name: string };
  /** What the provider is asking for (`login`, `consent`) and why; the page shows the reasons when it refuses. */
  prompt: { name: string; reasons: string[] };
  /** Why the consent page must refuse (the grant policy's answer); null when the user may accept. */
  refusal: Exclude<UserGrantRefusal, 'unknown_user'> | null;
}
