// review:unreviewed

import { z } from '@hono/zod-openapi';
import { errors, jwtVerify } from 'jose';
import { type AccessScope, accessScopes, appConfig } from 'shared';
import { unhandled } from 'shared/utils/unhandled';
import { AppError } from '#/core/app-error';
import type { RequestContext } from '#/core/context';
import { isDatabaseUnavailable } from '#/db/driver-client';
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

const claimIdSchema = z.string().min(1);

/** Custom JWT claims of an issued access token (`amr` follows RFC 8176; `auth_time` is step-up proof time). */
export const issuedClaimsSchema = z.discriminatedUnion('actor_kind', [
  z.object({
    actor_kind: z.literal('user'),
    organization_id: claimIdSchema,
    gid: claimIdSchema,
    auth_method: z.string().nullable(),
    connection_id: z.string().nullable(),
    amr: z.array(z.string()),
    auth_time: z.number().optional(),
  }),
  z.object({ actor_kind: z.literal('service_account'), organization_id: claimIdSchema, key_id: claimIdSchema }),
  z.object({ actor_kind: z.literal('installation'), organization_id: claimIdSchema, installation_id: claimIdSchema }),
]);

const accessTokenClaimsSchema = z.object({ sub: claimIdSchema, client_id: claimIdSchema, scope: z.string().optional() }).and(issuedClaimsSchema);

/** Extracts a three-segment Bearer JWT from the Authorization header, or null for opaque keys or missing headers. */
export function bearerJwtFrom(ctx: RequestContext): string | null {
  const bearer = ctx.req.header('authorization');
  if (!bearer?.toLowerCase().startsWith('bearer ')) return null;
  const value = bearer.slice(7).trim();
  return value.split('.').length === 3 ? value : null;
}

/**
 * Verifies an access token locally: its audience must be the resource the route serves (RFC 8707).
 * @throws AppError 401 `unauthorized` with `meta.reason` `token_expired` for an expired token, else `invalid_token`.
 *   A failed read of the signing keys keeps its own error: it says nothing about the token.
 */
export async function verifyAccessToken(jwt: string, audience: ResourceRef): Promise<VerifiedAccessToken> {
  const keySet = await getPublicJwkSet();
  try {
    // Enforce `at+jwt` to distinguish access tokens from other issuer JWTs (RFC 9068 §4).
    const { payload } = await jwtVerify(jwt, keySet, {
      issuer: appConfig.oauthUrl,
      audience: resourceUri(audience),
      typ: 'at+jwt',
    });
    const claims = accessTokenClaimsSchema.parse(payload);
    const scopes = accessScopes.parse(claims.scope);
    const token = { actorId: claims.sub, organizationId: claims.organization_id, scopes, clientId: claims.client_id };
    switch (claims.actor_kind) {
      case 'user': {
        const authMethod = authMethodClaimSchema.parse(claims.auth_method);
        return { ...token, kind: 'user', grantId: claims.gid, authMethod, connectionId: claims.connection_id };
      }
      case 'service_account':
        return { ...token, kind: 'service_account', keyId: claims.key_id };
      case 'installation':
        return { ...token, actorId: claims.installation_id, kind: 'installation' };
      default:
        return unhandled(claims);
    }
  } catch (error) {
    // An unknown `kid` reads the signing keys again in here.
    if (isDatabaseUnavailable(error)) throw error;
    const reason = error instanceof errors.JWTExpired ? 'token_expired' : 'invalid_token';
    throw new AppError(401, 'unauthorized', 'warn', { meta: { reason } });
  }
}
