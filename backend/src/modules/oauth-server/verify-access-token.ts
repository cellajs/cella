// review:unreviewed

import { z } from '@hono/zod-openapi';
import { errors, jwtVerify } from 'jose';
import { type AccessScope, accessScopes, appConfig } from 'shared';
import type { RequestContext } from '#/core/context';
import { AppError } from '#/core/error';
import { type AuthMethod, knownAuthMethods } from '#/modules/auth/core';
import { getPublicJwkSet } from '#/modules/oauth-server/keystore';
import { resourceUri } from '#/modules/oauth-server/resources';

interface VerifiedToken {
  actorId: string;
  tenantId: string;
  /** Explicit scope mask carried by the token; never implicitly expands to full actor bindings. */
  scopes: AccessScope[];
  clientId: string;
}

/** A verified token; an LTI tool's `actorId` is its installation, and its `clientId` the LTI tool's registration. */
export type VerifiedAccessToken =
  | (VerifiedToken & { kind: 'user'; grantId: string; authMethod: AuthMethod | null; connectionId: string | null })
  | (VerifiedToken & { kind: 'service_account'; keyId: string })
  | (VerifiedToken & { kind: 'installation' });

/** Coerces unknown auth method claims to null; tenant auth-method policies reject null methods. */
const authMethodClaimSchema = z.enum(knownAuthMethods).nullable().catch(null);

/** Expected JWT claim shape for issued access tokens, including legacy claim names for one release. */
const accessTokenClaimsSchema = z.object({
  sub: z.string().optional(),
  tenant_id: z.string().optional(),
  client_id: z.string().optional(),
  scope: z.string().optional(),
  actor_kind: z.string().optional(),
  gid: z.string().optional(),
  key_id: z.string().optional(),
  installation_id: z.string().optional(),
  auth_method: z.string().nullable().optional(),
  /** Legacy alias for `auth_method`; remove after prior-release tokens expire. */
  auth_strategy: z.string().nullable().optional(),
  connection_id: z.string().nullable().optional(),
});

/** Extracts a three-segment Bearer JWT from the Authorization header, or null for opaque keys or missing headers. */
export function bearerJwtFrom(ctx: RequestContext): string | null {
  const bearer = ctx.req.header('authorization');
  if (!bearer?.toLowerCase().startsWith('bearer ')) return null;
  const value = bearer.slice(7).trim();
  return value.split('.').length === 3 ? value : null;
}

/**
 * Verifies an access token locally: its audience must be one of the route's resources (RFC 8707).
 * @throws AppError 401 `unauthorized` with `meta.reason` `token_expired` for an expired token, else `invalid_token`.
 */
export async function verifyAccessToken(jwt: string, route: { tenantId: string; organizationId?: string }): Promise<VerifiedAccessToken> {
  const audiences = [resourceUri({ type: 'api', tenantId: route.tenantId })];
  if (route.organizationId) audiences.push(resourceUri({ type: 'mcp', tenantId: route.tenantId, organizationId: route.organizationId }));

  try {
    // Enforce `at+jwt` to distinguish access tokens from other issuer JWTs (RFC 9068 §4).
    const { payload } = await jwtVerify(jwt, await getPublicJwkSet(), { issuer: appConfig.oauthUrl, audience: audiences, typ: 'at+jwt' });
    const claims = accessTokenClaimsSchema.parse(payload);
    if (claims.sub && claims.tenant_id && claims.client_id) {
      const scopes = accessScopes.parse(claims.scope);
      const token = { actorId: claims.sub, tenantId: claims.tenant_id, scopes, clientId: claims.client_id };
      if (claims.actor_kind === 'user' && claims.gid) {
        return {
          ...token,
          kind: 'user',
          grantId: claims.gid,
          authMethod: authMethodClaimSchema.parse(claims.auth_method ?? claims.auth_strategy),
          connectionId: claims.connection_id ?? null,
        };
      }
      // Legacy `actor_kind: 'service'` from prior release; remove alongside `auth_strategy`.
      const legacy = claims.actor_kind === 'service';
      if ((legacy || claims.actor_kind === 'service_account') && claims.key_id) return { ...token, kind: 'service_account', keyId: claims.key_id };
      if ((legacy || claims.actor_kind === 'installation') && claims.installation_id) {
        return { ...token, actorId: claims.installation_id, kind: 'installation' };
      }
    }
    throw new AppError(401, 'unauthorized', 'warn', { meta: { reason: 'invalid_token' } });
  } catch (error) {
    if (error instanceof AppError) throw error;
    const reason = error instanceof errors.JWTExpired ? 'token_expired' : 'invalid_token';
    throw new AppError(401, 'unauthorized', 'warn', { meta: { reason } });
  }
}
