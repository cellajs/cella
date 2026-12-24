// review:unreviewed

import { TTLCache } from '#/lib/ttl-cache';
import type { UsedGrantRejection } from '#/modules/oauth-server/grant-policy';
import type { VerifiedAccessToken } from '#/modules/oauth-server/verify-access-token';
import type { UserModel } from '#/modules/user/user-db';

/** The grant policy's verdict on a person's active grant in one organization, with the user row for the token's actor. */
export type TokenGrantEntry = { rejection: UsedGrantRejection } | { rejection: null; user: UserModel };

interface CachedVerdict {
  entry: TokenGrantEntry;
  organizationId: string;
  clientId: string;
}

/** A verified token of a person: it acts as the user who consented. */
export type UserToken = Extract<VerifiedAccessToken, { kind: 'user' }>;

/**
 * Keyed by bindings version: the policy asks whether the user is a member of the organization.
 * A change to the user, an installed app, the policy or the grant's connection shows at most 15 seconds late.
 */
const tokenGrantCache = new TTLCache<CachedVerdict>({ maxEntries: 5000, defaultTtlMs: 15_000 });

const keyOf = (token: UserToken, bindingsVersion: string) => `${token.actorId}:${token.grantId}:${token.organizationId}:${bindingsVersion}`;

/**
 * The verdict cached for the token at this bindings version, or else the verdict `read` resolves.
 * @param read - Rejections returned by `read` are cached verdicts like any other.
 */
export const loadCachedTokenGrant = async (
  token: UserToken,
  bindingsVersion: string,
  read: () => Promise<TokenGrantEntry>,
): Promise<TokenGrantEntry> => {
  const verdict = await tokenGrantCache.load(keyOf(token, bindingsVersion), async () => ({
    entry: await read(),
    organizationId: token.organizationId,
    clientId: token.clientId,
  }));
  return verdict.entry;
};

/** After a change to a user's row. */
export const dropCachedTokenGrantsOfUser = (userId: string): void => {
  tokenGrantCache.invalidateByPrefix(`${userId}:`);
};

/** Drops cached verdicts for a deleted grant across all organizations. */
export const dropCachedTokenGrant = (userId: string, grantId: string): void => {
  tokenGrantCache.invalidateByPrefix(`${userId}:${grantId}:`);
};

/** After a change to a tenant's status or sign-in methods, or with `clientId` to one installation in the tenant. */
export const dropCachedTokenGrantsInOrganization = (organizationId: string, clientId?: string): void => {
  tokenGrantCache.invalidateWhere(
    (verdict) => verdict.organizationId === organizationId && (clientId === undefined || verdict.clientId === clientId),
  );
};
