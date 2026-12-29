// review:unreviewed

import type { Context } from 'hono';
import type { AccessScope } from 'shared';
import { AppError } from '#/core/app-error';
import type { Env } from '#/core/context';
import { xMiddleware } from '#/core/x-middleware';
import { baseDb } from '#/db/db';
import { admissionRejection, setAdmittedUserActor } from '#/middlewares/guard/admitted-bindings';
import { loadCachedApiKey } from '#/middlewares/guard/api-key-cache';
import { loadMemberships } from '#/middlewares/guard/membership-cache';
import { routeOrganizationId } from '#/middlewares/guard/route-organization-id';
import { loadCachedTokenGrant, type TokenGrantEntry, type UserToken } from '#/middlewares/guard/token-grant-cache';
import { machineBurstLimiter } from '#/middlewares/rate-limiter/limiters';
import { updateLastSeenAt } from '#/middlewares/update-last-seen';
import { usedGrantRejection } from '#/modules/oauth-server/grant-policy';
import { findActiveGrantBindings } from '#/modules/oauth-server/oauth-server-queries';
import { bearerChallenge, type ResourceRef } from '#/modules/oauth-server/resources';
import { bearerJwtFrom, type VerifiedAccessToken, verifyAccessToken } from '#/modules/oauth-server/verify-access-token';
import { type ApiKeyRejection, apiKeyFrom, apiKeyRejection, parseApiKey } from '#/modules/service-accounts/helpers/api-key';
import type { ServiceAccountModel } from '#/modules/service-accounts/service-accounts-db';
import { findApiKeyWithAccount } from '#/modules/service-accounts/service-accounts-queries';
import { loadTenant } from '#/modules/tenants/load-tenant';
import type { UserModel } from '#/modules/user/user-db';
import { findUserModelsByIds } from '#/modules/user/user-queries';

/** Returns a 401 rejecting a machine proof with `meta.reason`. */
export const unauthorized = (reason: string) => new AppError(401, 'unauthorized', 'warn', { meta: { reason } });

/**
 * The 401 of a key that does not authenticate. The response to a revoked or expired key holds `invalid_api_key`, as for
 * an unknown key: telling a caller that a key was once valid would disclose it. The request span records the finer reason.
 */
const apiKeyRejected = (rejection: ApiKeyRejection) =>
  new AppError(401, 'unauthorized', 'warn', {
    meta: { reason: rejection === 'service_account_disabled' ? rejection : 'invalid_api_key' },
    rejectionReason: rejection,
  });

/**
 * Runs `check`; a 401 from it gets the `invalid_token` challenge with the reason (RFC 6750 §3.1).
 * An access token that passes sets `tokenResource` to `ref`, for a later scope challenge.
 */
export const challengeRejection = async <T>(ctx: Context<Env>, ref: ResourceRef, check: () => Promise<T>): Promise<T> => {
  try {
    const checked = await check();
    if (bearerJwtFrom(ctx)) ctx.set('tokenResource', ref);
    return checked;
  } catch (error) {
    if (error instanceof AppError && error.status === 401) {
      const description = String(error.meta?.reason ?? 'invalid_token');
      ctx.header('WWW-Authenticate', bearerChallenge(ref, { error: 'invalid_token', description }));
    }
    throw error;
  }
};

/**
 * Sets the service account as actor, its bindings masked by the scopes of its `proof`, and never as system admin.
 * The actor holds no bindings while the account's tenant serves no one.
 */
export const setServiceActor = async (
  ctx: Context<Env>,
  account: ServiceAccountModel,
  scopes: readonly AccessScope[],
  proof: NonNullable<Env['Variables']['proof']>,
) => {
  ctx.set('proof', proof);
  ctx.set('isSystemAdmin', false);
  ctx.set('db', baseDb);
  const rejected = account.bindings.length > 0 && (await admissionRejection(ctx, await loadTenant(account.organizationId))) !== null;
  ctx.set('actor', {
    kind: 'service_account',
    id: account.id,
    organizationId: account.organizationId,
    bindings: rejected ? [] : account.bindings,
    scopes,
  });
};

/**
 * Sets the token's consenting user or `client_credentials` service account as actor, never as system admin.
 * @param audience - The resource this route serves: the token must be issued for it.
 */
export const setActorFromToken = async (ctx: Context<Env>, jwt: string, audience: ResourceRef): Promise<void> => {
  const token = await verifyAccessToken(jwt, audience);
  if (token.kind === 'installation') throw unauthorized('lti_installation_token');

  if (token.kind === 'user') {
    const { user, bindingsVersion } = await resolveUserToken(token);
    const held = await loadMemberships(user.id, bindingsVersion);
    ctx.set('user', user);
    ctx.set('proof', { type: 'access_token', id: token.grantId });
    ctx.set('isSystemAdmin', false);
    ctx.set('db', baseDb);
    const actor = {
      kind: 'user' as const,
      id: user.id,
      bindings: [],
      scopes: token.scopes,
      authMethod: token.authMethod,
      connectionId: token.connectionId,
    };
    await setAdmittedUserActor(
      ctx,
      actor,
      held.filter(({ organizationId }) => organizationId === token.organizationId),
    );
  } else {
    await setServiceActor(ctx, await resolveServiceToken(token), token.scopes, { type: 'access_token', id: token.keyId });
  }
};

/** A revoked grant stops the token, and a membership change narrows it, at the next request in every process. */
const resolveUserToken = async (token: UserToken): Promise<{ user: UserModel; bindingsVersion: string }> => {
  const active = await findActiveGrantBindings({ var: { db: baseDb } }, { grantId: token.grantId, userId: token.actorId });
  if (!active) throw unauthorized('grant_revoked');

  const { bindingsVersion } = active;
  const entry = await loadCachedTokenGrant(token, bindingsVersion, () => readTokenGrant(token));
  if (entry.rejection !== null) throw unauthorized(entry.rejection);
  return { user: entry.user, bindingsVersion };
};

const readTokenGrant = async (token: UserToken): Promise<TokenGrantEntry> => {
  const rejection = await usedGrantRejection(
    { userId: token.actorId, clientId: token.clientId, organizationId: token.organizationId },
    token.connectionId,
  );
  const [user] = rejection ? [] : await findUserModelsByIds({ var: { db: baseDb } }, { ids: [token.actorId] });
  return user ? { rejection: null, user } : { rejection: rejection ?? 'unknown_user' };
};

/** A revoked or expired key, a disabled account or an issuer without standing stops the token at its next request. */
const resolveServiceToken = async (token: Extract<VerifiedAccessToken, { kind: 'service_account' }>) => {
  const found = await findApiKeyWithAccount({ var: { db: baseDb } }, { key: { id: token.keyId }, actorId: token.actorId });
  if (!found) throw unauthorized('invalid_api_key');
  const rejection = apiKeyRejection(found);
  if (rejection) throw apiKeyRejected(rejection);
  updateLastSeenAt(found.account.id);
  return found.account;
};

/** Cached by hash; a revoke, roll or disable invalidates the account's cached API keys. */
const resolveApiKey = (hash: string) => loadCachedApiKey(hash, () => findApiKeyWithAccount({ var: { db: baseDb } }, { key: { hash } }));

const setActorFromApiKey = async (ctx: Context<Env>, raw: string): Promise<void> => {
  const parsed = parseApiKey(raw);
  if (!parsed) throw unauthorized('invalid_api_key');

  const resolved = await resolveApiKey(parsed.hash);
  if (!resolved) throw unauthorized('invalid_api_key');
  const rejection = apiKeyRejection(resolved);
  if (rejection) throw apiKeyRejected(rejection);
  const { apiKey, account } = resolved;
  updateLastSeenAt(account.id);
  await setServiceActor(ctx, account, apiKey.scopes, { type: 'api_key', id: apiKey.id });
};

/** Sets the actor from a secret API key or an access token; `tenantGuard` checks the URL's organization afterwards. */
export const machineGuard = xMiddleware(
  {
    functionName: 'machineGuard',
    type: 'x-guard',
    errors: [401, 403],
    security: [{ apiKey: [] }, { oauth2: [] }],
    provides: ['actor'],
    limiters: [machineBurstLimiter],
    name: 'Service',
    description:
      'Works with a secret API key or an access token, no session. The request acts as the service account, or the user who gave consent, within the scopes granted.',
  },
  async (ctx, next) => {
    const organizationId = routeOrganizationId(ctx);
    // A tool call runs its route with the MCP token its endpoint took; any other request needs a token issued for the API.
    const ref: ResourceRef = { type: ctx.env?.mcpToolCall ? 'mcp' : 'api', organizationId };
    const jwt = bearerJwtFrom(ctx);
    if (jwt) {
      await challengeRejection(ctx, ref, () => setActorFromToken(ctx, jwt, ref));
      return machineBurstLimiter(ctx, next);
    }

    const raw = apiKeyFrom(ctx);
    if (!raw) {
      ctx.header('WWW-Authenticate', bearerChallenge(ref));
      throw unauthorized('missing_api_key');
    }

    // API keys are server-only: reject browser requests carrying an Origin header.
    if (ctx.req.header('origin')) throw new AppError(403, 'forbidden', 'warn', { meta: { reason: 'browser_origin' } });

    await challengeRejection(ctx, ref, () => setActorFromApiKey(ctx, raw));
    return machineBurstLimiter(ctx, next);
  },
);
