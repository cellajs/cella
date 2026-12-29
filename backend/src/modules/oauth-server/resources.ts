// review:unreviewed

import { accessScopes, appConfig } from 'shared';
import { isUuid } from 'shared/utils/entity-id';
import { escapeRegExp } from 'shared/utils/escape-regexp';

/** The audience a token from this server carries: an organization's MCP server or REST API. */
export interface ResourceRef {
  type: 'api' | 'mcp';
  organizationId: string;
}

/** Builds the organization's RFC 8707 resource URI for `ref`, percent-encoding the path id. */
export function resourceUri(ref: ResourceRef): string {
  const organizationId = encodeURIComponent(ref.organizationId);
  return ref.type === 'mcp' ? `${appConfig.mcpUrl}/organizations/${organizationId}/mcp` : `${appConfig.apiUrl}/organizations/${organizationId}`;
}

/** Lowercases scheme and host, which compare case-insensitively (RFC 3986 §6.2.2.1); the path keeps its case. */
const withLowercaseOrigin = (uri: string) => uri.replace(/^[^:/?#]+:\/\/[^/?#]*/, (origin) => origin.toLowerCase());

const mcpResource = new RegExp(`^${escapeRegExp(withLowercaseOrigin(appConfig.mcpUrl))}/organizations/([^/]+)/mcp$`);
const apiResource = new RegExp(`^${escapeRegExp(withLowercaseOrigin(appConfig.apiUrl))}/organizations/([^/]+)$`);

/** Parses an API or MCP resource URI with a lowercased UUID `organizationId`, or returns null if unrecognized. */
export function parseResource(uri: string): ResourceRef | null {
  const canonical = withLowercaseOrigin(uri);
  const mcp = mcpResource.exec(canonical);
  const match = mcp ?? apiResource.exec(canonical);
  if (!match || !isUuid(match[1])) return null;
  return { type: mcp ? 'mcp' : 'api', organizationId: match[1].toLowerCase() };
}

/** Read-only scopes offered initially to MCP clients before write step-up. */
export const mcpReadScopes = accessScopes.offered.filter((scope) => scope.endsWith(':read'));

/** Space-separated read scopes advertised in MCP 401 challenges. */
export const mcpInitialScope = mcpReadScopes.join(' ');

/** Returns the RFC 9728 protected resource metadata URL for `ref`. */
export function resourceMetadataUrl(ref: ResourceRef): string {
  return `${resourceUri(ref)}/.well-known/oauth-protected-resource`;
}

type ChallengeRejection = { error: 'invalid_token'; description: string } | { error: 'insufficient_scope'; scope: string };

/**
 * Builds a `WWW-Authenticate` Bearer challenge header (RFC 6750 §3, RFC 9728 §5.1).
 * @param ref - Target resource, or null outside organization routes (omits `resource_metadata`).
 */
export function bearerChallenge(ref: ResourceRef | null, rejection?: ChallengeRejection): string {
  const initialScope = ref?.type === 'mcp' ? mcpInitialScope : '';
  const scope = rejection?.error === 'insufficient_scope' ? rejection.scope : initialScope;
  const params = [
    rejection && `error="${rejection.error}"`,
    rejection?.error === 'invalid_token' && `error_description="${rejection.description}"`,
    ref && `resource_metadata="${resourceMetadataUrl(ref)}"`,
    scope && `scope="${scope}"`,
  ].filter(Boolean);
  return params.length ? `Bearer ${params.join(', ')}` : 'Bearer';
}

/** RFC 9728: the metadata document served at `resourceMetadataUrl`. */
export function protectedResourceMetadata(ref: ResourceRef) {
  return {
    resource: resourceUri(ref),
    resource_name: `${appConfig.name} ${ref.type === 'mcp' ? 'MCP' : 'API'}`,
    authorization_servers: [appConfig.oauthUrl],
    // Advertise read scopes initially for MCP clients; write scopes require step-up.
    scopes_supported: ref.type === 'mcp' ? mcpReadScopes : [...accessScopes.offered],
    bearer_methods_supported: ['header'],
    resource_documentation: `${appConfig.frontendUrl}/docs`,
  };
}
