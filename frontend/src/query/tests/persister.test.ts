// review:unreviewed

import 'fake-indexeddb/auto';
import '~/query/tests/query-client-env';
import { dehydrate, QueryClient } from '@tanstack/react-query';
import { appConfig } from 'shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NetworkError } from '~/lib/api';
import type { QueryMeta } from '~/query/query-meta';
import type { DehydratedMutation } from '~/query/types';

// The env's navigator has no locks API: a tab's liveness falls back to the age of its entry.
vi.stubGlobal('document', { addEventListener: vi.fn(), visibilityState: 'visible' });
const addWindowListener = vi.fn();
Object.assign(window, { addEventListener: addWindowListener });
const sessionStorageMap = new Map<string, string>();
vi.stubGlobal('sessionStorage', {
  getItem: (key: string) => sessionStorageMap.get(key) ?? null,
  setItem: (key: string, value: string) => sessionStorageMap.set(key, value),
  removeItem: (key: string) => sessionStorageMap.delete(key),
});

const { flushPersister, resetPersister, restorePersistedCache, shouldPersistQuery } = await import('~/query/persister');
const { bindLocalUserDb, getLocalUserDb, sweepLocalUserDbs } = await import('~/query/local-user-db');
const { registerVariablesVersion } = await import('~/query/writes/mutation-variables');
const { resetReleaseStale } = await import('~/service-worker/app-update');
const { signInOfferQueryOptions, pendingMagicLinkQueryOptions, redeemedLinkQueryOptions } = await import('~/modules/auth/query');
const { yjsTokenQueryOptions } = await import('~/modules/common/yjs/query');
const { totpKeyQueryOptions } = await import('~/modules/auth/account/query');
const { organizationsListQueryOptions } = await import('~/modules/organization/query');
const { cursorOf, setCursor } = await import('~/query/sync/sync-store');

/** Collected at load: the harness clears a mock's calls before each test. */
const pageHideListeners: (() => void)[] = addWindowListener.mock.calls.filter(([type]) => type === 'pagehide').map(([, listener]) => listener);

const [productType] = appConfig.productEntityTypes;
const productKey = (organizationId: string) => [productType, 'list', organizationId];
const thisTabId = () => sessionStorageMap.get(`${appConfig.slug}-tab-session-id`);
const tabEntries = async () => getLocalUserDb()!.meta.where('key').startsWith('rq:mut:').toArray();
const storedSync = async () => (await getLocalUserDb()!.meta.get('rq'))?.sync;
const storedQuery = async (queryKey: unknown[]) => getLocalUserDb()!.queries.get(`rq:${JSON.stringify(queryKey)}`);

const storedWrite = (mutationKey: unknown[], variables: unknown): DehydratedMutation => ({
  mutationKey,
  meta: { variablesVersion: 1 },
  state: {
    context: undefined,
    data: undefined,
    error: null,
    failureCount: 0,
    failureReason: null,
    isPaused: true,
    status: 'pending',
    variables,
    submittedAt: 100,
  },
});

/** Queues a write that an outage paused, with the `meta` its module gives it. */
const queueWrite = (client: QueryClient, mutationKey: unknown[], variables: unknown, meta?: QueryMeta) =>
  client.getMutationCache().build(client, { mutationKey, meta }, storedWrite(mutationKey, variables).state);

/** Writes the changes the persister noted without waiting out the write throttle. */
const save = () => flushPersister();

/** Opens a tab: restores a client the way a database bind does, and the store is written from that client. */
const reload = async (client = new QueryClient()) => {
  // Every mutation key has defaults, as each module's `query.ts` sets them for its writes before the restore.
  client.setMutationDefaults([], { mutationFn: () => new Promise(() => {}) });
  resetPersister();
  await restorePersistedCache(client);
  return client;
};

beforeEach(() => {
  bindLocalUserDb('u1');
  resetReleaseStale();
  resetPersister();
});

afterEach(async () => {
  await sweepLocalUserDbs(() => []);
});

// Uses the app's own query options: a query that must stay out of the local database is checked as declared.
describe('the queries the persister saves', () => {
  it('must not persist the Yjs token, the pending magic link, token data or a TOTP key, while an ordinary query persists', async () => {
    const client = new QueryClient();
    const yjsToken = yjsTokenQueryOptions({ entityType: 'attachment', entityId: 'attachment-1', tenantId: 'tenant-1', organizationId: 'org-1' });
    await client.query({ ...yjsToken, queryFn: async () => 'a-bearer-token' });
    await client.query({ ...pendingMagicLinkQueryOptions, queryFn: async () => ({ email: 'other@example.com' }) });
    await client.query({ ...redeemedLinkQueryOptions('invitation', 'token-1'), queryFn: async () => ({ email: 'invited@example.com' }) });
    await client.query({ ...totpKeyQueryOptions(), queryFn: async () => ({ totpUri: 'otpauth://totp/x', manualKey: 'SECRET' }) });
    await client.query({ queryKey: ['organization', 'list'], queryFn: async () => [] });

    const { queries } = dehydrate(client, { shouldDehydrateQuery: shouldPersistQuery });

    expect(queries.map((query) => query.queryKey)).toEqual([['organization', 'list']]);
  });
});

describe('the cache as the persister saves it and the bind restores it', () => {
  it('restores the cache as the last write left it: a changed query updated, a dropped one gone, product and context alike', async () => {
    const client = await reload();
    client.setQueryData(productKey('org-1'), [{ id: 'p1' }], { updatedAt: 1000 });
    client.setQueryData(productKey('org-2'), [{ id: 'p2' }], { updatedAt: 1000 });
    client.setQueryData(['me'], { name: 'user' }, { updatedAt: 2000 });
    await save();
    // The next write: one list changed, the other is gone, the context query is as it was.
    client.setQueryData(productKey('org-1'), [{ id: 'p1' }, { id: 'p3' }], { updatedAt: 3000 });
    client.removeQueries({ queryKey: productKey('org-2') });
    await save();

    const reloaded = await reload();
    expect(reloaded.getQueryData(productKey('org-1'))).toEqual([{ id: 'p1' }, { id: 'p3' }]);
    expect(reloaded.getQueryData(productKey('org-2'))).toBeUndefined();
    expect(reloaded.getQueryData(['me'])).toEqual({ name: 'user' });
  });

  // A toast rule in `meta` is a function the store refuses: the whole write failed, queued writes included (0.40.0).
  it('stores the cache when a list, a probe or a queued write carries a toast rule, as the organization list, the sign-in offer and the organization create do', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    const client = await reload();
    const organizations = organizationsListQueryOptions({});
    await client.infiniteQuery({ ...organizations, queryFn: async () => ({ results: [], totalSize: 0 }) });
    await client.query({ ...signInOfferQueryOptions, queryFn: async () => ({ restrictedMode: false, emailEnabled: true, federations: [] }) });
    client.setQueryData(productKey('org-1'), [{ id: 'p1' }]);
    const variables = { body: [{ name: 'Offline org' }] };
    queueWrite(client, ['organization', 'create'], variables, { suppressGlobalErrorToast: (error) => error.type === 'slug_exists' });
    await save();

    const reloaded = await reload();
    expect(logged).not.toHaveBeenCalled();
    expect(reloaded.getQueryData(productKey('org-1'))).toEqual([{ id: 'p1' }]);
    expect(reloaded.getQueryData(organizations.queryKey)).toMatchObject({ pages: [{ results: [] }] });
    expect(reloaded.getQueryData(signInOfferQueryOptions.queryKey)).toMatchObject({ restrictedMode: false });
    expect(
      reloaded
        .getMutationCache()
        .getAll()
        .map(({ state, meta }) => [state.variables, meta]),
    ).toEqual([[variables, { variablesVersion: 1 }]]);
    logged.mockRestore();
  });

  it('wipes the cached queries but keeps the queued writes when an older release wrote the cache', async () => {
    const client = await reload();
    client.setQueryData(productKey('org-1'), [{ id: 'p1' }]);
    client.setQueryData(['me'], { name: 'user' });
    queueWrite(client, [productType, 'create'], { title: 'offline edit' });
    await save();
    const db = getLocalUserDb()!;
    // The meta entry of an older layout carried every query that was no product list: it goes with the bust.
    await db.meta.put(Object.assign({ ...(await db.meta.get('rq'))!, clientCacheVersion: appConfig.clientCacheVersion - 1 }, { bundledQueries: [] }));

    const reloaded = await reload();
    expect(reloaded.getQueryCache().getAll()).toHaveLength(0);
    expect(await db.meta.get('rq')).not.toHaveProperty('bundledQueries');
    expect(
      reloaded
        .getMutationCache()
        .getAll()
        .map(({ state }) => state.variables),
    ).toEqual([{ title: 'offline edit' }]);
    expect((await db.meta.get('rq'))?.clientCacheVersion).toBe(appConfig.clientCacheVersion);
  });

  it('restores and saves its queue alone when a newer release wrote the cache before it loaded, as after a rollback deploy', async () => {
    const updateKey = [productType, 'update'];
    registerVariablesVersion(updateKey, 1, () => null);
    const client = await reload();
    client.setQueryData(['me'], { name: 'user' });
    queueWrite(client, updateKey, { id: 'p1' });
    await save();
    const db = getLocalUserDb()!;
    await db.meta.put({ ...(await db.meta.get('rq'))!, clientCacheVersion: appConfig.clientCacheVersion + 1 });
    const [own] = await tabEntries();
    const unread = { ...storedWrite(updateKey, { rowId: 'p2' }), meta: { variablesVersion: 2 } };
    await db.meta.put({ ...own, mutations: [...own.mutations!, unread] });

    const reloaded = await reload();
    expect(reloaded.getQueryData(['me'])).toBeUndefined();
    expect(
      reloaded
        .getMutationCache()
        .getAll()
        .map(({ state }) => state.variables),
    ).toEqual([{ id: 'p1' }]);
    reloaded.setQueryData(['me'], { name: 'changed' });
    queueWrite(reloaded, updateKey, { id: 'p3' });
    await save();

    expect((await storedQuery(['me']))?.state.data).toEqual({ name: 'user' });
    const [entry] = await tabEntries();
    expect(entry.mutations?.map(({ state }) => state.variables)).toEqual([{ rowId: 'p2' }, { id: 'p1' }, { id: 'p3' }]);
  });

  // An edit queued after a newer release wrote the cache survives a close of this tab.
  it('keeps saving its queue, and nothing else, once a newer release wrote the cache', async () => {
    const client = await reload();
    client.setQueryData(['me'], { name: 'user' });
    await save();
    const db = getLocalUserDb()!;
    await db.meta.put({ ...(await db.meta.get('rq'))!, clientCacheVersion: appConfig.clientCacheVersion + 1 });

    queueWrite(client, [productType, 'update'], { id: 'p1', ops: { name: 'offline edit' } });
    client.setQueryData(productKey('org-1'), [{ id: 'p1', name: 'offline edit' }]);
    await save();

    const [entry] = await tabEntries();
    expect(entry.key).toBe(`rq:mut:${thisTabId()}`);
    expect(entry.mutations?.map(({ state }) => state.variables)).toEqual([{ id: 'p1', ops: { name: 'offline edit' } }]);
    expect((await db.meta.get('rq'))?.clientCacheVersion).toBe(appConfig.clientCacheVersion + 1);
    expect(await storedQuery(productKey('org-1'))).toBeUndefined();
  });

  it('stores a query that is no product list as an entry of its own, and restores it from there', async () => {
    const client = await reload();
    client.setQueryData(['me'], { name: 'user' });
    await save();

    expect((await storedQuery(['me']))?.state.data).toEqual({ name: 'user' });
    expect((await reload()).getQueryData(['me'])).toEqual({ name: 'user' });
  });

  it('writes a changed query again after the write that held it failed', async () => {
    const db = getLocalUserDb()!;
    const client = await reload();
    client.setQueryData(productKey('org-1'), [{ id: 'p1' }]);
    const failOnce = vi.spyOn(db.queries, 'bulkPut').mockRejectedValueOnce(new Error('QuotaExceededError'));
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});

    await save();
    await save();

    expect(await db.queries.count()).toBe(1);
    failOnce.mockRestore();
    logged.mockRestore();
  });

  it('restores a cache no tab wrote for days, its queued writes included', async () => {
    const threeDaysAgo = Date.now() - 3 * 24 * 60 * 60 * 1000;
    const client = await reload();
    client.setQueryData(productKey('org-1'), [{ id: 'p1' }], { updatedAt: threeDaysAgo });
    queueWrite(client, [productType, 'update'], { id: 'p1', ops: { name: 'offline edit' } });
    await save();
    const db = getLocalUserDb()!;
    await db.meta.put({ ...(await db.meta.get('rq'))!, timestamp: threeDaysAgo });

    const reloaded = await reload();
    expect(reloaded.getQueryData(productKey('org-1'))).toEqual([{ id: 'p1' }]);
    expect(
      reloaded
        .getMutationCache()
        .getAll()
        .map(({ state }) => state.variables),
    ).toEqual([{ id: 'p1', ops: { name: 'offline edit' } }]);
  });

  // The invalidation never reached disk: an invalidated list, product or other, came back from a reload as fresh.
  it('restores an invalidated query as invalidated', async () => {
    const client = await reload();
    const keys = [productKey('org-1'), ['organization', 'list']];
    for (const key of keys) client.setQueryData(key, [{ id: 'a' }]);
    await save();
    await client.invalidateQueries({ refetchType: 'none' });
    await save();

    const reloaded = await reload();
    expect(keys.map((key) => reloaded.getQueryState(key)?.isInvalidated)).toEqual([true, true]);
  });

  // A failed refetch dropped the stored copy, and the next offline cold boot showed the root error page.
  it('keeps the last data of a query whose refetch got no response, restored invalidated, and drops it on a 404', async () => {
    const client = await reload();
    const offlineKey = ['me', 'memberships'];
    const goneKey = ['organization', 'detail', 'o1'];
    for (const key of [offlineKey, goneKey]) await client.query({ queryKey: key, queryFn: async () => ({ results: [{ id: 'm1' }] }) });
    const { dataUpdatedAt } = client.getQueryState(offlineKey)!;
    await save();
    const fail = (error: Error) => () => Promise.reject(error);
    await client.query({ queryKey: offlineKey, queryFn: fail(new NetworkError('Failed to fetch')), staleTime: 0, retry: false }).catch(() => {});
    await client
      .query({ queryKey: goneKey, queryFn: fail(Object.assign(new Error('gone'), { status: 404 })), staleTime: 0, retry: false })
      .catch(() => {});
    await save();

    const reloaded = await reload();
    expect(reloaded.getQueryState(offlineKey)).toMatchObject({
      status: 'success',
      error: null,
      data: { results: [{ id: 'm1' }] },
      dataUpdatedAt,
      isInvalidated: true,
    });
    expect(reloaded.getQueryState(goneKey)).toBeUndefined();
  });

  // Discarding a cache that failed to hydrate deleted the queue of every tab, open tabs included.
  it("keeps every tab's queued writes when it discards the cache", async () => {
    const client = await reload();
    client.setQueryData(['me'], { name: 'user' });
    queueWrite(client, [productType, 'update'], { id: 'p1', ops: { name: 'offline edit' } });
    await save();
    const db = getLocalUserDb()!;
    const [own] = await tabEntries();
    await db.meta.put({ ...own, key: 'rq:mut:open-tab' });
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});

    // A client that cannot read the stored data fails to hydrate it.
    const unreadable = () => {
      throw new Error('unreadable');
    };
    await reload(new QueryClient({ defaultOptions: { hydrate: { deserializeData: unreadable } } }));

    expect(await db.queries.count()).toBe(0);
    expect((await tabEntries()).map(({ mutations }) => mutations?.length)).toEqual([1, 1]);
    logged.mockRestore();
  });

  it('stores a change made just before the tab closes, without waiting out the write throttle', async () => {
    const client = await reload();
    client.setQueryData(productKey('org-1'), [{ id: 'p1', name: 'last edit' }]);

    expect(pageHideListeners).not.toHaveLength(0);
    for (const listener of pageHideListeners) listener();

    // Under the one-second throttle: only the hide listener can have written it.
    await vi.waitFor(async () => expect(await getLocalUserDb()!.queries.count()).toBe(1), { timeout: 500 });
  });

  // A queued write and its optimistic rows waited out the write throttle: a tab killed without a pagehide lost both.
  it('stores a write paused offline with its optimistic rows before the write throttle ends', async () => {
    const client = await reload();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    client.setQueryData(productKey('org-1'), [{ id: 'p1', name: 'offline edit' }]);
    queueWrite(client, [productType, 'update'], { id: 'p1', ops: { name: 'offline edit' } });
    // Fake time stops short of the throttle and real timers drop its write: only an unthrottled write stores the queue.
    await vi.advanceTimersByTimeAsync(999);
    vi.useRealTimers();

    await vi.waitFor(async () => expect((await tabEntries()).length).toBe(1), { timeout: 500 });
    expect(await getLocalUserDb()!.queries.count()).toBe(1);
  });

  // The queue was diffed by its mutations' state objects: an edit folded into queued variables waited out the throttle.
  it('stores an edit folded into a queued write at the next mutation cache change, before the write throttle ends', async () => {
    const client = await reload();
    const variables = { id: 'p1', ops: { name: 'offline edit' } };
    queueWrite(client, [productType, 'update'], variables);
    await save();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    variables.ops.name = 'folded edit';
    // A mutation the store leaves out: its event is the only change the persister hears.
    client.getMutationCache().build(client, { mutationKey: ['thing', 'idle'] });
    await vi.advanceTimersByTimeAsync(999);
    vi.useRealTimers();

    const storedVariables = async () => (await tabEntries())[0]?.mutations?.map(({ state }) => state.variables);
    await vi.waitFor(async () => expect(await storedVariables()).toEqual([{ id: 'p1', ops: { name: 'folded edit' } }]), { timeout: 500 });
  });

  // A cursor reached disk before its rows: a tab killed between skipped that range at its next catchup.
  it('keeps the sync checkpoint off disk while the write that holds its rows fails', async () => {
    const db = getLocalUserDb()!;
    const client = await reload();
    client.setQueryData(productKey('org-1'), [{ id: 'p1', name: 'from the stream' }]);
    const failOnce = vi.spyOn(db.queries, 'bulkPut').mockRejectedValueOnce(new Error('QuotaExceededError'));
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});

    setCursor({ organizationId: 'org-1', productType }, 8);
    await save();
    expect(await storedSync()).toBeUndefined();

    await save();
    expect((await storedSync())?.orgs['org-1'].cursors).toEqual({ [productType]: 8 });
    expect(await db.queries.count()).toBe(1);
    failOnce.mockRestore();
    logged.mockRestore();
  });

  it('stores the sync checkpoint with the snapshot taken beside it, never with an older one', async () => {
    const db = getLocalUserDb()!;
    const client = await reload();
    client.setQueryData(productKey('org-1'), [{ id: 'p1' }]);
    setCursor({ organizationId: 'org-1', productType }, 1);
    const writing = save();
    // The next range's rows and cursor arrive while that write runs.
    client.setQueryData(productKey('org-2'), [{ id: 'p2' }]);
    setCursor({ organizationId: 'org-2', productType }, 2);
    await writing;

    const stored = async () => ({ rows: await db.queries.count(), orgs: Object.keys((await storedSync())?.orgs ?? {}) });
    expect(await stored()).toEqual({ rows: 1, orgs: ['org-1'] });
    await save();
    expect(await stored()).toEqual({ rows: 2, orgs: ['org-1', 'org-2'] });
  });

  // A catchup that ran first took the restored lists as absent and moved past changes they lack.
  it('invalidates every restored query when a catchup gave the page a checkpoint before the restore ended', async () => {
    const client = await reload();
    client.setQueryData(productKey('org-1'), [{ id: 'p1' }]);
    setCursor({ organizationId: 'org-1', productType }, 7);
    await save();

    resetPersister();
    const next = new QueryClient();
    const restoring = restorePersistedCache(next);
    setCursor({ organizationId: 'org-1', productType }, 500);
    await restoring;

    expect(next.getQueryState(productKey('org-1'))?.isInvalidated).toBe(true);
    expect(cursorOf({ organizationId: 'org-1', productType })).toBe(500);
  });

  // The list of a closed tab was shown as complete to the cursor of a tab that never held it.
  it('trusts a product query another tab stored only where the tab of the stored checkpoint held the same rows as fresh', async () => {
    const [same, other, invalidated, member] = [productKey('org-1'), productKey('org-2'), productKey('org-3'), ['member', 'list']];
    const client = await reload();
    for (const queryKey of [same, other, invalidated, member])
      client.setQueryData(queryKey, [{ id: 'r1', name: 'old', seq: 1 }], { updatedAt: 1000 });
    await client.invalidateQueries({ queryKey: invalidated, refetchType: 'none' });
    setCursor({ organizationId: 'org-1', productType }, 500);
    await save();
    const db = getLocalUserDb()!;
    const entry = await db.meta.get('rq');
    if (!entry) throw new Error('not stored');

    // The other tab stores its copies, then this tab its entry again. A tab's own edit keeps the `seq` from before it.
    for (const queryKey of [same, invalidated]) client.setQueryData(queryKey, [{ id: 'r1', name: 'old', seq: 2 }], { updatedAt: 2000 });
    for (const queryKey of [other, member]) client.setQueryData(queryKey, [{ id: 'r1', name: 'new', seq: 2 }], { updatedAt: 2000 });
    await save();
    await db.meta.put(entry);

    const next = await reload();
    expect(next.getQueryState(same)?.isInvalidated).toBe(false);
    expect(next.getQueryState(other)?.isInvalidated).toBe(true);
    expect(next.getQueryState(invalidated)?.isInvalidated).toBe(true);
    // No cursor speaks for a query of no product: invalidated, it would fail a read when it opens offline.
    expect(next.getQueryState(member)?.isInvalidated).toBe(false);
  });
});

describe('the queued writes of every tab', () => {
  // A queue in the shared meta entry let a tab's write overwrite another tab's queue: each tab writes its own entry.
  it('restores every queued write once: no tab overwrites the queue of another, or takes over one still open', async () => {
    const client = await reload();
    queueWrite(client, [productType, 'update'], { id: 'own' });
    await save();
    const db = getLocalUserDb()!;
    // A tab that is still open has written its own queue...
    await db.meta.put({
      key: 'rq:mut:other-open-tab',
      timestamp: Date.now(),
      mutations: [storedWrite([productType, 'update'], { id: 'other' })],
    });
    // ...and a tab that crashed hours ago left one behind.
    await db.meta.put({
      key: 'rq:mut:dead-tab',
      timestamp: Date.now() - 3 * 60 * 60 * 1000,
      mutations: [storedWrite([productType, 'update'], { id: 'crashed' })],
    });

    const reloaded = await reload();

    const ids = reloaded
      .getMutationCache()
      .getAll()
      .map(({ state }) => (state.variables as { id: string }).id);
    expect(ids.sort()).toEqual(['crashed', 'own']);
    // The open tab keeps its entry, the dead one's is taken over, and this tab's own stays until its next write.
    expect((await tabEntries()).map((entry) => entry.key).sort()).toEqual(['rq:mut:other-open-tab', `rq:mut:${thisTabId()}`].sort());
  });

  // The restore deleted a dead tab's entry and stored its queue only at this tab's first write, up to a second later.
  it("keeps a dead tab's queue when this tab reloads before its first write", async () => {
    const db = getLocalUserDb()!;
    await db.meta.put({ key: 'rq', timestamp: Date.now() });
    await db.meta.put({
      key: 'rq:mut:dead-tab',
      timestamp: Date.now() - 3 * 60 * 60 * 1000,
      mutations: [storedWrite([productType, 'update'], { id: 'crashed' })],
    });

    await reload();
    const reloaded = await reload();

    expect(
      reloaded
        .getMutationCache()
        .getAll()
        .map(({ state }) => state.variables),
    ).toEqual([{ id: 'crashed' }]);
  });

  // A write without mutation defaults was stored, failed after the reload for want of a `mutationFn`, and counted at sign-out.
  it('stores no write that a reload cannot replay: its mutation key has no defaults', async () => {
    resetPersister();
    const client = new QueryClient();
    client.setMutationDefaults([productType, 'update'], { mutationFn: () => new Promise(() => {}) });
    await restorePersistedCache(client);
    queueWrite(client, [productType, 'update'], { id: 'p1' });
    queueWrite(client, ['membership', 'update'], { id: 'm1' });
    await save();

    const [entry] = await tabEntries();
    expect(entry.mutations?.map(({ state }) => state.variables)).toEqual([{ id: 'p1' }]);
  });
});

describe('a queued write across a change of its variables shape', () => {
  /** A delete whose module declares version 2: rows under `rows`, where version 1 held them under `tasks`. */
  const versionedKey = [productType, 'delete'];

  beforeEach(() => {
    registerVariablesVersion(versionedKey, 2, (variables) => {
      if (typeof variables !== 'object' || variables === null || !('tasks' in variables)) return null;
      const { tasks, ...rest } = variables;
      return { ...rest, rows: tasks };
    });
  });

  it('restores a queued delete stored without a variables version in the shape this release reads', async () => {
    const client = await reload();
    client.setQueryData(['me'], { name: 'user' });
    queueWrite(client, versionedKey, { tenantId: 't', tasks: [{ id: 'p1' }] });
    await save();
    // The store as a release before versions left it: a queue without stamps.
    const db = getLocalUserDb()!;
    const [entry] = await tabEntries();
    await db.meta.put({ ...entry, mutations: (entry.mutations ?? []).map(({ meta: _stamp, ...mutation }) => mutation) });

    const restored = await reload();

    expect(
      restored
        .getMutationCache()
        .getAll()
        .map(({ meta, state }) => ({ meta, state })),
    ).toMatchObject([{ meta: { variablesVersion: 2 }, state: { variables: { tenantId: 't', rows: [{ id: 'p1' }] } } }]);
  });
});
