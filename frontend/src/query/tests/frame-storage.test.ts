// review:unreviewed

import 'fake-indexeddb/auto';
import { MutationObserver, onlineManager } from '@tanstack/react-query';
import { appConfig } from 'shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { stubLocalStorage } from '~/query/tests/query-client-env';

vi.mock('~/lib/embedded-context', async () => {
  const { appConfig } = await import('shared');
  return { isEmbedded: true, sharedNamePrefix: `embedded-${appConfig.slug}`, embeddedSessionSecret: () => 'token' };
});
// The page is in view: the test environment has no `document` to observe.
vi.mock('~/lib/page-visibility', () => ({
  isPageVisible: () => true,
  onPageVisibilityChange: () => () => {},
  whenPageVisible: async () => {},
  whenPageOpened: async () => {},
  pageVisibilityKnown: async () => {},
}));
vi.mock('~/routes/-router-instance', () => ({ getRouter: () => ({ state: { matches: [] } }) }));
stubLocalStorage();
Object.assign(window, { location: { reload: vi.fn() } });

// The entries are the storage's own keys, as in a browser.
class TabStorage {
  getItem(key: string) {
    return Object.hasOwn(this, key) ? Reflect.get(this, key) : null;
  }
  setItem(key: string, value: string) {
    Reflect.set(this, key, value);
  }
  removeItem(key: string) {
    Reflect.deleteProperty(this, key);
  }
}
const tab = new TabStorage();
vi.stubGlobal('sessionStorage', tab);

/** A launch loads the page anew in the same tab, so each module starts over. */
async function launch(userId: string) {
  vi.resetModules();
  const { queryClient } = await import('~/query/query-client');
  const { unsavedStore } = await import('~/modules/common/form/unsaved-store');
  const { getLocalUserDb } = await import('~/query/local-user-db');
  const { userStore } = await import('~/modules/user/user-store');
  const { syncWriteOptions } = await import('~/query/writes/mutation-queue');
  const { endSession } = await import('~/modules/auth/sign-out/end-session');
  queryClient.setMutationDefaults(['thing', 'update'], { ...syncWriteOptions, mutationFn: () => new Promise(() => {}) });
  (await import('~/query/local-user-storage')).initLocalUserStorage();
  // Cast: the storage reads the id alone.
  userStore.setState({ user: { id: userId } as never });
  const queued = () =>
    queryClient
      .getMutationCache()
      .getAll()
      .map(({ state }) => state.variables);
  return { queryClient, unsavedStore, getLocalUserDb, endSession, queued };
}

const stored = () => Object.entries(tab).map(([key, value]) => `${key} ${value}`);

describe('what a platform frame keeps of its person', () => {
  const edit = { id: 'row-1', ops: { name: 'Unsent' } };

  beforeEach(async () => {
    for (const key of Object.keys(tab)) tab.removeItem(key);
    onlineManager.setOnline(true);
    const { queryClient, unsavedStore } = await launch('person-1');
    queryClient.setQueryData(['thing', 'list'], { results: [{ id: 'row-1', name: 'Read' }] });
    unsavedStore.getState().setForm('form-1', { name: 'Unsaved' });
    new MutationObserver<unknown, Error, typeof edit>(queryClient, { mutationKey: ['thing', 'update'] }).mutate(edit).catch(() => {});
  });

  it('gives the unsent edit and the unsaved values back to the same person, and stores nothing that was read', async () => {
    expect(stored().join()).not.toContain('Read');

    const { unsavedStore, getLocalUserDb, queued } = await launch('person-1');

    expect(queued()).toEqual([expect.objectContaining({ id: 'row-1', ops: { name: 'Unsent' } })]);
    expect(unsavedStore.getState().forms).toEqual({ 'form-1': { name: 'Unsaved' } });
    expect(getLocalUserDb()).toBeNull();
    expect((await indexedDB.databases()).filter(({ name }) => name?.includes(appConfig.slug))).toEqual([]);
  });

  it('keeps the unsent work when the session is lost', async () => {
    const { endSession } = await launch('person-1');
    await endSession('lost');

    expect((await launch('person-1')).queued()).toHaveLength(1);
  });

  it("must not show or send the last person's work under the next one's session, and deletes it", async () => {
    const { unsavedStore, queued } = await launch('person-2');

    expect(queued()).toEqual([]);
    expect(unsavedStore.getState().forms).toEqual({});
    expect(stored().join()).not.toMatch(/Unsent|Unsaved|person-1/);
  });
});
