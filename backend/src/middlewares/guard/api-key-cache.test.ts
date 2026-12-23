// review:unreviewed

import { describe, expect, it, vi } from 'vitest';
import { type ApiKeyCacheEntry, dropCachedApiKeys, loadCachedApiKey } from './api-key-cache';

/** A partial entry: the cache reads only the account id. */
const keyOf = (accountId: string, revokedAt: string | null = null) => ({ apiKey: { revokedAt }, account: { id: accountId } }) as ApiKeyCacheEntry;

describe('api key cache', () => {
  it('drops every cached key of an account, so its next use reads again', async () => {
    const read = vi.fn(async () => keyOf('account-1'));
    await loadCachedApiKey('hash-1', read);
    await loadCachedApiKey('hash-2', read);
    await loadCachedApiKey('hash-1', read);
    expect(read).toHaveBeenCalledTimes(2);

    dropCachedApiKeys('account-1');

    await loadCachedApiKey('hash-1', read);
    await loadCachedApiKey('hash-2', read);
    expect(read).toHaveBeenCalledTimes(4);
  });

  it('must not cache a key read before its revocation via a read still in flight at the drop', async () => {
    let resolveRead: (entry: ApiKeyCacheEntry) => void = () => {};
    const pending = loadCachedApiKey('hash-3', () => new Promise<ApiKeyCacheEntry>((resolve) => (resolveRead = resolve)));

    dropCachedApiKeys('account-2');
    resolveRead(keyOf('account-2'));
    expect((await pending)?.apiKey.revokedAt).toBeNull();

    const revoked = await loadCachedApiKey('hash-3', async () => keyOf('account-2', '2026-01-01T00:00:00.000Z'));
    expect(revoked?.apiKey.revokedAt).not.toBeNull();
  });

  it('caches no unknown key', async () => {
    const read = vi.fn(async () => undefined);

    expect(await loadCachedApiKey('hash-4', read)).toBeUndefined();
    expect(await loadCachedApiKey('hash-4', read)).toBeUndefined();
    expect(read).toHaveBeenCalledTimes(2);
  });
});
