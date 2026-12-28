// review:unreviewed

import { z } from '@hono/zod-openapi';
import { errors, jwtVerify } from 'jose';
import { type AccessScope, accessScopes, appConfig } from 'shared';
import { AppError } from '#/core/app-error';
import type { RequestContext } from '#/core/context';
import { type AuthMethod, knownAuthMethods } from '#/modules/auth/core';
import { getPublicJwkSet } from '#/modules/oauth-server/keystore';
import { type ResourceRef, resourceUri } from '#/modules/oauth-server/resources';

interface VerifiedToken {
  actorId: string;
  organizationId: string;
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

/** Expected JWT claim shape for issued access tokens. */
const accessTokenClaimsSchema = z.object({
  sub: z.string().optional(),
  organization_id: z.string().optional(),
  client_id: z.string().optional(),
  scope: z.string().optional(),
  actor_kind: z.string().optional(),
  gid: z.string().optional(),
  key_id: z.string().optional(),
  installation_id: z.string().optional(),
  auth_method: z.string().nullable().optional(),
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
 * @param audiences - The resources the route serves, all of one organization.
 * @throws AppError 401 `unauthorized` with `meta.reason` `token_expired` for an expired token, else `invalid_token`.
 */
export async function verifyAccessToken(jwt: string, audiences: ResourceRef[]): Promise<VerifiedAccessToken> {
  try {
    // An empty list never means any audience: a route without a resource accepts no token.
    if (!audiences.length) throw new AppError(401, 'unauthorized', 'warn', { meta: { reason: 'invalid_token' } });
    // Enforce `at+jwt` to distinguish access tokens from other issuer JWTs (RFC 9068 §4).
    const { payload } = await jwtVerify(jwt, await getPublicJwkSet(), {
      issuer: appConfig.oauthUrl,
      audience: audiences.map(resourceUri),
      typ: 'at+jwt',
    });
    const claims = accessTokenClaimsSchema.parse(payload);
    if (claims.sub && claims.organization_id && claims.client_id) {
      const scopes = accessScopes.parse(claims.scope);
      const token = { actorId: claims.sub, organizationId: claims.organization_id, scopes, clientId: claims.client_id };
      if (claims.actor_kind === 'user' && claims.gid) {
        return {
          ...token,
          kind: 'user',
          grantId: claims.gid,
          authMethod: authMethodClaimSchema.parse(claims.auth_method),
          connectionId: claims.connection_id ?? null,
        };
      }
      if (claims.actor_kind === 'service_account' && claims.key_id) return { ...token, kind: 'service_account', keyId: claims.key_id };
      if (claims.actor_kind === 'installation' && claims.installation_id) return { ...token, actorId: claims.installation_id, kind: 'installation' };
    }
    throw new AppError(401, 'unauthorized', 'warn', { meta: { reason: 'invalid_token' } });
  } catch (error) {
    if (error instanceof AppError) throw error;
    const reason = error instanceof errors.JWTExpired ? 'token_expired' : 'invalid_token';
    throw new AppError(401, 'unauthorized', 'warn', { meta: { reason } });
  }
}
