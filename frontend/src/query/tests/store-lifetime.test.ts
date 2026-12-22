// review:unreviewed

import 'fake-indexeddb/auto';
import { appConfig } from 'shared';
import { expect, it } from 'vitest';
import { stubLocalStorage } from '~/query/tests/query-client-env';

stubLocalStorage();

const sources = import.meta.glob<string>(['../../**/*.{ts,tsx}', '!../../**/*.test.{ts,tsx}', '!../../**/tests/**'], {
  query: '?raw',
  import: 'default',
  eager: true,
});
const modules = import.meta.glob<Record<string, unknown>>(['../../**/*.{ts,tsx}', '!../../**/*.test.{ts,tsx}', '!../../**/tests/**']);

interface PersistedStore {
  persist: { getOptions: () => { name?: string } };
}
const isPersisted = (value: unknown): value is PersistedStore =>
  (typeof value === 'function' || typeof value === 'object') && !!value && 'persist' in value;

// A session end and the dev reset clear only the stores these rules cover: a store that breaks one outlives its user.
it("must give every persisted store a lifetime: a per-user one is registered, any other carries the app's prefix", async () => {
  const storeModules = Object.keys(sources).filter(
    (path) => sources[path].includes("from 'zustand/middleware'") && sources[path].includes('persist('),
  );
  expect(storeModules.length).toBeGreaterThan(0);
  const { localUserStores } = await import('~/query/idb-kv-storage');
  for (const path of storeModules) {
    for (const store of Object.values(await modules[path]()).filter(isPersisted)) {
      if (localUserStores.map((entry): unknown => entry.store()).includes(store)) continue;
      expect(store.persist.getOptions().name, path).toMatch(new RegExp(`^${appConfig.slug}-`));
    }
  }
});
