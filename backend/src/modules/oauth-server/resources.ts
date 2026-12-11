// review status:unreviewed

import { accessScopes, appConfig } from 'shared';
import type { ResourceRef } from 'shared/oauth-consent';
import { escapeRegExp } from 'shared/utils/escape-regexp';

export type { ResourceRef };

/**
 * The tenant-qualified RFC 8707 resource identifier of `ref`: a token never crosses tenants.
 * Ids are percent-encoded: a guard builds its challenge header from path ids before anything checks them.
 */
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

/** Null for a URI outside this deployment's resources; the tenant id is lowercased to match `routeTarget`. */
export function parseResource(uri: string): ResourceRef | null {
  const canonical = withLowercaseOrigin(uri);
  const mcp = mcpResource.exec(canonical);
  if (mcp) return { type: 'mcp', tenantId: mcp[1].toLowerCase(), organizationId: mcp[2] };
  const api = apiResource.exec(canonical);
  if (api) return { type: 'api', tenantId: api[1].toLowerCase() };
  return null;
}

/** Every offered read scope, which an MCP client asks for first: its first consent grants no write. */
const readScopes = accessScopes.offered.filter((scope) => scope.endsWith(':read'));

/** The read scopes, space-separated, as the MCP endpoint's 401 challenge names them. */
export const mcpInitialScope = readScopes.join(' ');

/** RFC 9728: where a protected resource publishes its metadata; the `WWW-Authenticate` challenge points here. */
export function resourceMetadataUrl(ref: ResourceRef): string {
  return `${resourceUri(ref)}/.well-known/oauth-protected-resource`;
}

type ChallengeRefusal = { error: 'invalid_token'; description: string } | { error: 'insufficient_scope'; scope: string };

/**
 * The `WWW-Authenticate` value of every machine-facing refusal (RFC 6750 §3, RFC 9728 §5.1).
 * @param ref - The addressed resource; null on a route outside every tenant, which leaves out `resource_metadata`.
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
    // An MCP client asks for these when no challenge names a scope, and steps up from there.
    scopes_supported: ref.type === 'mcp' ? readScopes : [...accessScopes.offered],
    bearer_methods_supported: ['header'],
    resource_documentation: `${appConfig.frontendUrl}/docs`,
  };
}
