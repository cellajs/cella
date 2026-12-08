import 'fake-indexeddb/auto';
import { QueryClient } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('shared', () => {
  const productEntityTypes = ['task', 'label', 'attachment'];
  const channelEntityTypes = ['organization', 'workspace', 'project'];
  return {
    appConfig: { slug: 'test-app', productEntityTypes, channelEntityTypes, clientCacheVersion: 1 },
    isProduct: (type: string) => productEntityTypes.includes(type),
    isChannel: (type: string) => channelEntityTypes.includes(type),
  };
});

// One test lens in the list, at schema v1: the engine, the cache migration and the persister run as shipped.
vi.mock('shared/schema-evolution/lens-list', () => ({
  lenses: [
    {
      id: '2026-07-01-attachment-name-to-title',
      entityType: 'attachment',
      description: 'rename attachment.name to title',
      phase: 'contract',
      delta: { rename: { from: 'name', to: 'title' } },
    },
  ],
}));

vi.mock('shared/schema-evolution', async (importOriginal) => {
  const engine = await importOriginal<typeof import('shared/schema-evolution')>();
  return { ...engine, migrateCachedEntity: vi.fn(engine.migrateCachedEntity) };
});

vi.stubGlobal('window', { addEventListener: vi.fn(), removeEventListener: vi.fn() });

const sessionStorageMap = new Map<string, string>();
vi.stubGlobal('sessionStorage', {
  getItem: (key: string) => sessionStorageMap.get(key) ?? null,
  setItem: (key: string, value: string) => sessionStorageMap.set(key, value),
  removeItem: (key: string) => sessionStorageMap.delete(key),
});

const { flushPersister, resetPersister, restorePersistedCache } = await import('~/query/persister');
const { bindLocalUserDb, getLocalUserDb, sweepLocalUserDbs } = await import('~/query/local-user-db');
const { isReleaseStale, resetReleaseStale } = await import('~/query/schema-version-guard');
const { migrateCachedEntity } = await import('shared/schema-evolution');

const queuedMutation = (variables: Record<string, unknown>) => ({
  mutationKey: ['attachment', 'update'] as unknown[],
  state: {
    context: undefined,
    data: undefined,
    error: null,
    failureCount: 0,
    failureReason: null,
    isPaused: true,
    status: 'pending' as const,
    variables,
    submittedAt: 100,
  },
});

/** Seed an old-shape attachment cache at a given persisted schema ordinal, with the queue a closed tab left. */
async function seedCache(schemaVersion: number) {
  const db = getLocalUserDb()!;
  await db.meta.put({ key: 'rq', timestamp: Date.now(), clientCacheVersion: 1, schemaVersion });
  // Without the locks API, a record this old belongs to a closed tab, whose queue the restore takes over.
  const closedAt = Date.now() - 3 * 60 * 60 * 1000;
  await db.meta.put({
    key: 'rq:mut:closed-tab',
    timestamp: closedAt,
    mutations: [
      queuedMutation({ id: 'a1', ops: { name: 'offline edit' }, stx: { mutationId: 'm1', sourceId: 's1', fieldTimestamps: { name: '100:0:s1' } } }),
    ],
  });
  await db.queries.put({
    id: 'rq:["attachment","list"]',
    queryHash: '["attachment","list"]',
    queryKey: ['attachment', 'list'],
    state: { data: [{ id: 'a1', name: 'pic' }], dataUpdatedAt: 100, status: 'success' } as never,
    dehydratedAt: 100,
  });
}

/** A tab that opens on the store: a client restored as the bind of its database restores it. */
async function restore(client = new QueryClient()) {
  resetPersister();
  await restorePersistedCache(client);
  return client;
}

describe('persister lens boot migration', () => {
  beforeEach(() => {
    bindLocalUserDb('u1');
    resetReleaseStale();
    resetPersister();
    vi.clearAllMocks();
  });

  afterEach(async () => {
    await sweepLocalUserDbs(() => []);
  });

  it('migrates cached rows + queued mutations and advances the pointer', async () => {
    await seedCache(0);

    const restored = await restore();

    expect(restored.getQueryData(['attachment', 'list'])).toEqual([{ id: 'a1', title: 'pic' }]);
    expect(restored.getMutationCache().getAll()[0].state.variables).toMatchObject({
      ops: { title: 'offline edit' },
      stx: { fieldTimestamps: { title: '100:0:s1' } },
    });

    // Pointer advanced on disk, a second restore runs no migration.
    const meta = await getLocalUserDb()!.meta.get('rq');
    expect(meta!.schemaVersion).toBe(1);
    vi.mocked(migrateCachedEntity).mockClear();
    await restore();
    expect(migrateCachedEntity).not.toHaveBeenCalled();
  });

  it('leaves a store a newer release migrated as it is: restores nothing from it and never writes to it', async () => {
    const db = getLocalUserDb()!;
    const client = new QueryClient();
    const writeAttempt = async () => {
      client.setQueryData(['me'], { name: 'user' }, { updatedAt: Date.now() });
      await flushPersister();
    };
    /** The pointer on disk, and whether the attempted write reached it. */
    const onDisk = async () => ({
      schemaVersion: (await db.meta.get('rq'))?.schemaVersion,
      written: (await db.queries.get('rq:["me"]')) !== undefined,
    });

    // The store is ahead at boot: a rollback deploy, or a newer tab migrated first.
    await seedCache(5);
    expect((await restore(client)).getQueryCache().getAll()).toEqual([]);
    await writeAttempt();
    expect(await onDisk()).toEqual({ schemaVersion: 5, written: false });
    expect(await db.queries.count()).toBe(1);

    // A newer tab migrates the store forward after this release booted on it, and the broadcast is lost: the write checks the disk.
    resetReleaseStale();
    await seedCache(1);
    await restore(client);
    await db.meta.put({ ...(await db.meta.get('rq'))!, schemaVersion: 2 });
    await writeAttempt();
    expect(isReleaseStale()).toBe(true);
    expect(await onDisk()).toEqual({ schemaVersion: 2, written: false });
  });
});
