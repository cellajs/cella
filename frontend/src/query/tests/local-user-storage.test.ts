import 'fake-indexeddb/auto';
import { MutationObserver, onlineManager } from '@tanstack/react-query';
import { persistQueryClientSave } from '@tanstack/react-query-persist-client';
import { Dexie } from 'dexie';
import { appConfig } from 'shared';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { stubLocalStorage } from '~/query/tests/query-client-env';

// A window that delivers events, so another tab's write to `localStorage` reaches this tab as the browser sends it.
const reload = vi.fn();
vi.stubGlobal('window', Object.assign(new EventTarget(), { location: { reload, assign: vi.fn() }, setTimeout: window.setTimeout }));
vi.mock('~/routes/-router-instance', () => ({ getRouter: () => ({ state: { matches: [{ staticData: { boundary: 'app' } }] } }) }));

stubLocalStorage();

const { ApiError, NetworkError } = await import('~/lib/api');
/** What the API client throws for a gateway's 503. */
const gatewayError = () => new ApiError({ status: 503, type: 'service_unavailable', severity: 'error' });
const { userStore, userStorageKey } = await import('~/modules/user/user-store');
const { getLocalUserDb } = await import('~/query/local-user-db');
const { onError } = await import('~/query/on-error');
const { queryClient } = await import('~/query/query-client');
const { persister, persistOptions } = await import('~/query/persister');
const { localUserStorageReady } = await import('~/query/local-user-storage');
const { endSession } = await import('~/modules/auth/end-session');

const dbName = (owner: string) => `${appConfig.slug}:${owner}`;
const admin = { id: 'admin-1', email: 'admin@example.test' };
const target = { id: 'user-1', email: 'user@example.test' };

/** The `storage` event another tab's sign-in, sign-out or profile edit fires here, carrying the user it stored. */
const storeInAnotherTab = (user: { id: string; email: string } | null) =>
  window.dispatchEvent(
    Object.assign(new Event('storage'), { key: userStorageKey, newValue: JSON.stringify({ state: { user, lastUser: user }, version: 1 }) }),
  );

afterEach(async () => {
  queryClient.clear();
  onlineManager.setOnline(true);
  reload.mockClear();
  userStore.getState().reset();
  for (const owner of [admin.id, target.id]) await Dexie.delete(dbName(owner));
});

/** What the provider's cache subscription writes after a cache change, without the write throttle. */
const persistCache = async () => {
  await persistQueryClientSave({ queryClient, persister, dehydrateOptions: persistOptions.dehydrateOptions });
  await persister.flush();
};
const storedQueue = async () =>
  (await getLocalUserDb()!.meta.where('key').startsWith('rq:mut:').toArray()).flatMap(({ mutations = [] }) => mutations.map(({ state }) => state));
const pausedInMemory = () =>
  queryClient
    .getMutationCache()
    .getAll()
    .filter(({ state }) => state.isPaused)
    .map(({ state }) => state.variables);

/** An edit made offline, parked in the queue; once online its request waits for `answer`. */
function queueOfflineEdit(variables: { name: string; stx?: { mutationId: string } }) {
  const request = { answer: (_error: Error) => {} };
  onlineManager.setOnline(false);
  new MutationObserver<unknown, Error, typeof variables>(queryClient, {
    mutationKey: ['thing', 'queued'],
    retryDelay: 0,
    mutationFn: async () => {
      if (!onlineManager.isOnline()) throw new NetworkError('Failed to fetch');
      await new Promise((_resolve, reject) => (request.answer = reject));
    },
  })
    .mutate(variables)
    .catch(() => {});
  return request;
}

describe('the per-user database follows who is signed in', () => {
  it('must not replay a paused write under the session of a user who signed in in another tab', async () => {
    userStore.setState({ user: target as never });
    const sent: string[] = [];
    onlineManager.setOnline(false);
    const edit = new MutationObserver(queryClient, {
      mutationKey: ['thing', 'update'],
      retryDelay: 0,
      mutationFn: async () => {
        if (!onlineManager.isOnline()) throw new NetworkError('Failed to fetch');
        sent.push(target.id);
      },
    });
    // The edit never settles: the tab drops it pending.
    edit.mutate().catch(() => {});
    const paused = () =>
      queryClient
        .getMutationCache()
        .getAll()
        .filter((mutation) => mutation.state.isPaused);
    await vi.waitFor(() => expect(paused()).toHaveLength(1));

    // The same user's profile edit, saved in another tab, leaves the tab and its queue alone.
    storeInAnotherTab({ ...target, email: 'renamed@example.test' });
    expect(paused()).toHaveLength(1);
    expect(getLocalUserDb()?.name).toBe(dbName(target.id));
    expect(reload).not.toHaveBeenCalled();

    // Another user signs in elsewhere: the queue is gone within the event, before any focus or online event resumes it.
    storeInAnotherTab(admin);
    expect(queryClient.getMutationCache().getAll()).toEqual([]);
    onlineManager.setOnline(true);
    await queryClient.resumePausedMutations();
    expect(sent).toEqual([]);

    // The database closes, kept on disk for its user's next session, and the tab boots again as whoever is signed in.
    await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce());
    expect(getLocalUserDb()).toBeNull();
    expect(await Dexie.exists(dbName(target.id))).toBe(true);
  });

  it('forgets an expired user with their database, which the bind under way must not create anew', async () => {
    // The bind starts as the page's first module reads the store, and is still opening the database when the user is forgotten
    userStore.setState({ user: target as never });
    const opening = getLocalUserDb()?.kv.put({ key: 'board', value: '{}' });
    void endSession('expired');
    await opening?.catch(() => {});

    expect(userStore.getState()).toMatchObject({ user: null, lastUser: null });
    expect(getLocalUserDb()).toBeNull();
    await vi.waitFor(async () => expect(await Dexie.exists(dbName(target.id))).toBe(false));
  });

  it('must not lose the writes a lost session left queued when the same user signs in again on the page: they return to memory and stay stored', async () => {
    // Signing in restores the user's empty database, then an edit made offline pauses and is stored.
    userStore.setState({ user: target as never });
    await localUserStorageReady();
    queueOfflineEdit({ name: 'offline edit' });
    await vi.waitFor(() => expect(pausedInMemory()).toHaveLength(1));
    await persistCache();
    expect(await storedQueue()).toMatchObject([{ variables: { name: 'offline edit' } }]);

    // The session is lost: the cache is cleared and the database closes, kept on disk.
    await endSession('lost');
    expect(queryClient.getMutationCache().getAll()).toEqual([]);

    // Signing in again binds the same database with no reload, and the first cache write comes before any restore.
    userStore.setState({ user: target as never });
    queryClient.setQueryData(['thing', 'after-sign-in'], { id: 1 });
    await persistCache();
    await localUserStorageReady();

    expect(await storedQueue()).toMatchObject([{ variables: { name: 'offline edit' } }]);
    expect(pausedInMemory()).toEqual([{ name: 'offline edit' }]);
  });

  // Only paused mutations were stored, so the write after the replay's resume deleted it, and the 401 then cleared memory: it was nowhere.
  it('must not lose an edit whose replay meets the lost session: it stays stored while its request runs and returns at the next sign-in', async () => {
    vi.stubGlobal('location', new URL('https://app.example/organization/attachments'));
    userStore.setState({ user: target as never });
    await localUserStorageReady();
    const request = queueOfflineEdit({ name: 'offline edit', stx: { mutationId: 'm-1' } });
    await vi.waitFor(() => expect(pausedInMemory()).toHaveLength(1));
    await persistCache();

    // Back online, the replay's request is out: the store keeps it as the paused mutation it was, attempted.
    onlineManager.setOnline(true);
    void queryClient.resumePausedMutations();
    await vi.waitFor(() => expect(pausedInMemory()).toHaveLength(0));
    await persistCache();
    expect(await storedQueue()).toMatchObject([{ isPaused: true, failureCount: 1, variables: { name: 'offline edit' } }]);

    // The session ended meanwhile: the global handler ends it on its 401, as on any lost session's.
    vi.mocked(onError).mockImplementationOnce(() => void endSession('lost'));
    request.answer(Object.assign(new Error('Unauthorized'), { status: 401, type: 'session_expired' }));
    await vi.waitFor(() => expect(getLocalUserDb()).toBeNull());

    // Online, the restored replay goes out at once: it is in memory, and stored as paused until it settles.
    userStore.setState({ user: target as never });
    await localUserStorageReady();
    const inMemory = queryClient.getMutationCache().getAll();
    expect(inMemory.map(({ state }) => state.variables)).toMatchObject([{ name: 'offline edit' }]);
    expect(await storedQueue()).toMatchObject([{ isPaused: true, variables: { name: 'offline edit' } }]);
  });

  // A replay a gateway answered settled as an error, and the next write dropped it from the stored queue.
  it('must not lose an edit whose replay meets a deploy: the gateway answers it and the probe, the app goes offline and the replay waits stored', async () => {
    const gateway = () => new Response(null, { status: 503 });
    const probe = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => gateway());
    onTestFinished(() => probe.mockRestore());
    userStore.setState({ user: target as never });
    await localUserStorageReady();
    onlineManager.setOnline(false);
    new MutationObserver<unknown, Error, { name: string; stx: { mutationId: string } }>(queryClient, {
      mutationKey: ['thing', 'queued'],
      // A gateway's answer waits out the probe's attempts, as the default backoff does.
      retryDelay: (_failureCount, error) => (error instanceof NetworkError ? 0 : 800),
      mutationFn: async () => {
        if (!onlineManager.isOnline()) throw new NetworkError('Failed to fetch');
        throw gatewayError();
      },
    })
      .mutate({ name: 'offline edit', stx: { mutationId: 'm-2' } })
      .catch(() => {});
    await vi.waitFor(() => expect(pausedInMemory()).toHaveLength(1));

    onlineManager.setOnline(true);
    void queryClient.resumePausedMutations();
    await vi.waitFor(() => expect(pausedInMemory()).toHaveLength(0));
    await vi.waitFor(() => expect(pausedInMemory()).toHaveLength(1), { timeout: 4000 });
    await persistCache();

    expect(onlineManager.isOnline()).toBe(false);
    expect(await storedQueue()).toMatchObject([{ isPaused: true, variables: { name: 'offline edit' } }]);
  });

  // Behind a healthy edge the probe found the API reachable, so the replay settled as an error after three sends and was dropped.
  it('must not lose an edit whose replay meets a deploy behind a healthy edge: it retries past any count, stored, until the API answers', async () => {
    const probe = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(null, { status: 204 }));
    onTestFinished(() => probe.mockRestore());
    userStore.setState({ user: target as never });
    await localUserStorageReady();
    onlineManager.setOnline(false);
    const deploy = { sends: 0, over: false };
    new MutationObserver<unknown, Error, { name: string; stx: { mutationId: string } }>(queryClient, {
      mutationKey: ['thing', 'queued'],
      retryDelay: 0,
      mutationFn: async () => {
        if (!onlineManager.isOnline()) throw new NetworkError('Failed to fetch');
        deploy.sends++;
        if (!deploy.over) throw gatewayError();
      },
    })
      .mutate({ name: 'offline edit', stx: { mutationId: 'm-3' } })
      .catch(() => {});
    await vi.waitFor(() => expect(pausedInMemory()).toHaveLength(1));

    onlineManager.setOnline(true);
    void queryClient.resumePausedMutations();
    await vi.waitFor(() => expect(deploy.sends).toBeGreaterThan(5));
    await persistCache();
    expect(await storedQueue()).toMatchObject([{ isPaused: true, variables: { name: 'offline edit' } }]);

    deploy.over = true;
    await vi.waitFor(() => expect(queryClient.getMutationCache().getAll()[0]?.state.status).toBe('success'));
    await persistCache();
    expect(await storedQueue()).toEqual([]);
    expect(onlineManager.isOnline()).toBe(true);
  });
});
