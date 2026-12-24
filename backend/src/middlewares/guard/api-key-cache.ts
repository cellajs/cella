// review:unreviewed

import { TTLCache } from '#/lib/ttl-cache';
import type { ApiKeyModel } from '#/modules/service-accounts/api-keys-db';
import type { KeyWithCreator } from '#/modules/service-accounts/helpers/api-key';
import type { ServiceAccountModel } from '#/modules/service-accounts/service-accounts-db';

/** A key and what `apiKeyRejection` reads with it, cached under the key hash. */
export interface ApiKeyCacheEntry extends KeyWithCreator {
  apiKey: ApiKeyModel;
  account: ServiceAccountModel;
}

// Within this 10-second TTL, a revoke or disable reaches other processes and a creator's membership change reaches all.
const apiKeyCache = new TTLCache<ApiKeyCacheEntry>({ maxEntries: 5000, defaultTtlMs: 10_000 });

/** The cached key and account for a key hash, or else what `read` resolves; an unknown key is never cached. */
export const loadCachedApiKey = (hash: string, read: () => Promise<ApiKeyCacheEntry | undefined>): Promise<ApiKeyCacheEntry | undefined> =>
  apiKeyCache.load(hash, read);

/** Drops every cached key of the account; a read in flight at the drop stores nothing. */
export const dropCachedApiKeys = (accountId: string): void => {
  apiKeyCache.invalidateWhere((entry) => entry.account.id === accountId);
};
