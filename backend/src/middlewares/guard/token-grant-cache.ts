// review:unreviewed

import { TTLCache } from '#/lib/ttl-cache';
import type { UsedGrantRefusal } from '#/modules/oauth-server/grant-policy';
import type { VerifiedAccessToken } from '#/modules/oauth-server/verify-access-token';
import type { UserModel } from '#/modules/user/user-db';

/** The grant policy's verdict on a person's active grant in one tenant, with the user row for the token's actor. */
export type TokenGrantEntry = { refusal: UsedGrantRefusal } | { refusal: null; user: UserModel };

interface CachedVerdict {
  entry: TokenGrantEntry;
  tenantId: string;
  clientId: string;
}

/** A verified token of a person: it acts as the user who consented. */
export type UserToken = Extract<VerifiedAccessToken, { kind: 'user' }>;

/**
 * Keyed by bindings version: the policy asks whether the user is a member of the tenant.
 * A change to the user, an installed app, the policy or the grant's connection shows at most 15 seconds late.
 */
const tokenGrantCache = new TTLCache<CachedVerdict>({ maxEntries: 5000, defaultTtlMs: 15_000 });

const keyOf = (token: UserToken, bindingsVersion: string) => `${token.actorId}:${token.grantId}:${token.tenantId}:${bindingsVersion}`;

/**
 * The verdict cached for the token at this bindings version, or else the verdict `read` resolves.
 * @param read - A refusal from `read` is a verdict and is cached like any other.
 */
export const loadCachedTokenGrant = async (
  token: UserToken,
  bindingsVersion: string,
  read: () => Promise<TokenGrantEntry>,
): Promise<TokenGrantEntry> => {
  const verdict = await tokenGrantCache.load(keyOf(token, bindingsVersion), async () => ({
    entry: await read(),
    tenantId: token.tenantId,
    clientId: token.clientId,
  }));
  return verdict.entry;
};

/** After a change to a user's row. */
export const dropCachedTokenGrantsOfUser = (userId: string): void => {
  tokenGrantCache.invalidateByPrefix(`${userId}:`);
};

/** After a grant is deleted: the verdicts on its tokens, in every tenant they name. */
export const dropCachedTokenGrant = (userId: string, grantId: string): void => {
  tokenGrantCache.invalidateByPrefix(`${userId}:${grantId}:`);
};

/** After a change to a tenant's status or sign-in methods, or with `clientId` to one installation in the tenant. */
export const dropCachedTokenGrantsInTenant = (tenantId: string, clientId?: string): void => {
  tokenGrantCache.invalidateWhere((verdict) => verdict.tenantId === tenantId && (clientId === undefined || verdict.clientId === clientId));
};
