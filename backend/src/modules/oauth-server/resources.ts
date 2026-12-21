// review:unreviewed

import { accessScopes, appConfig } from 'shared';
import type { ResourceRef } from 'shared/oauth-consent';
import { escapeRegExp } from 'shared/utils/escape-regexp';

export type { ResourceRef };

/** Builds the tenant-scoped RFC 8707 resource URI for `ref`, percent-encoding path ids. */
export function resourceUri(ref: ResourceRef): string {
  const tenantId = encodeURIComponent(ref.tenantId);
  return ref.type === 'mcp'
    ? `${appConfig.mcpUrl}/tenants/${tenantId}/organizations/${encodeURIComponent(ref.organizationId)}/mcp`
    : `${appConfig.apiUrl}/tenants/${tenantId}`;
}

/** Lowercases scheme and host, which compare case-insensitively (RFC 3986 §6.2.2.1); the path keeps its case. */
const withLowercaseOrigin = (uri: string) => uri.replace(/^[^:/?#]+:\/\/[^/?#]*/, (origin) => origin.toLowerCase());

const mcpResource = new RegExp(`^${escapeRegExp(withLowercaseOrigin(appConfig.mcpUrl))}/tenants/([^/]+)/organizations/([^/]+)/mcp$`);
const apiResource = new RegExp(`^${escapeRegExp(withLowercaseOrigin(appConfig.apiUrl))}/tenants/([^/]+)$`);

/** Parses an API or MCP resource URI with lowercased `tenantId`, or returns null if unrecognized. */
export function parseResource(uri: string): ResourceRef | null {
  const canonical = withLowercaseOrigin(uri);
  const mcp = mcpResource.exec(canonical);
  if (mcp) return { type: 'mcp', tenantId: mcp[1].toLowerCase(), organizationId: mcp[2] };
  const api = apiResource.exec(canonical);
  if (api) return { type: 'api', tenantId: api[1].toLowerCase() };
  return null;
}

/** Read-only scopes offered initially to MCP clients before write step-up. */
const readScopes = accessScopes.offered.filter((scope) => scope.endsWith(':read'));

/** Space-separated read scopes advertised in MCP 401 challenges. */
export const mcpInitialScope = readScopes.join(' ');

/** Returns the RFC 9728 protected resource metadata URL for `ref`. */
export function resourceMetadataUrl(ref: ResourceRef): string {
  return `${resourceUri(ref)}/.well-known/oauth-protected-resource`;
}

type ChallengeRefusal = { error: 'invalid_token'; description: string } | { error: 'insufficient_scope'; scope: string };

/**
 * Builds a `WWW-Authenticate` Bearer challenge header (RFC 6750 §3, RFC 9728 §5.1).
 * @param ref - Target resource, or null outside tenant routes (omits `resource_metadata`).
 */
export function bearerChallenge(ref: ResourceRef | null, refusal?: ChallengeRefusal): string {
  const initialScope = ref?.type === 'mcp' ? mcpInitialScope : '';
  const scope = refusal?.error === 'insufficient_scope' ? refusal.scope : initialScope;
  const params = [
    refusal && `error="${refusal.error}"`,
    refusal?.error === 'invalid_token' && `error_description="${refusal.description}"`,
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
    scopes_supported: ref.type === 'mcp' ? readScopes : [...accessScopes.offered],
    bearer_methods_supported: ['header'],
    resource_documentation: `${appConfig.frontendUrl}/docs`,
  };
}
