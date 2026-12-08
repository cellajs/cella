import { TTLCache } from '#/lib/ttl-cache';
import type { ApiKeyModel } from '#/modules/service-accounts/api-keys-db';
import type { KeyWithIssuer } from '#/modules/service-accounts/helpers/api-key';
import type { ServiceAccountModel } from '#/modules/service-accounts/service-accounts-db';

/** A key and what `apiKeyRefusal` reads with it, as the guard resolves them together; keyed by the key hash. */
export interface ApiKeyCacheEntry extends KeyWithIssuer {
  apiKey: ApiKeyModel;
  account: ServiceAccountModel;
}

// 10 seconds, as the session cache: a revoke or disable drops the account's keys in its own process, another holds them
// that long. An issuer's membership change counts within that long in every process.
const apiKeyCache = new TTLCache<ApiKeyCacheEntry>({ maxSize: 5000, defaultTtl: 10_000 });

/**
 * The cached key and account for a key hash, or else what `read` resolves, cached for the key's next uses.
 * @returns The key and its account, or undefined for an unknown key, which is never cached.
 */
export const loadCachedApiKey = (hash: string, read: () => Promise<ApiKeyCacheEntry | undefined>): Promise<ApiKeyCacheEntry | undefined> =>
  apiKeyCache.load(hash, read);

/** After a revoke, roll, or account status change: every cached key of the account is dropped, and no read in flight stores one. */
export const dropCachedApiKeys = (accountId: string): void => {
  apiKeyCache.invalidateWhere((entry) => entry.account.id === accountId);
};
