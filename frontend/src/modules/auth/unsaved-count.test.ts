// review:unreviewed

import 'fake-indexeddb/auto';
import '~/query/tests/query-client-env';
import type { Dexie } from 'dexie';
import { afterEach, describe, expect, it, vi } from 'vitest';

const { bindLocalUserDb, closeLocalUserDb, watchLocalUserDb } = await import('~/query/local-user-db');
const { readUnsaved } = await import('~/modules/auth/unsaved-count');

type Db = ReturnType<typeof bindLocalUserDb>;
type Blob = Parameters<Db['blobs']['bulkAdd']>[0][number];

afterEach(closeLocalUserDb);

const channel = { tenantId: 'tenant-1', organizationId: 'org-1' };
const document = { entityType: 'attachment', ...channel, seedId: 'gen-1', bytes: 0, updateBytes: 0, updatedAt: 0, lastOpenedAt: 0 } as const;
// The cast leaves out a write's state: the count reads none of it.
const queue = (key: string, writes: number) => ({ key, timestamp: 0, mutations: Array.from({ length: writes }, () => ({ state: {} }) as never) });
const file = (id: string, overrides: Partial<Blob>) =>
  ({ id: `${id}:raw`, attachmentId: id, variant: 'raw', organizationId: 'org-1', source: 'upload', uploadStatus: 'pending', ...overrides }) as Blob;

// A sign-out deletes the database: whatever this leaves out is lost without a question.
describe('what a sign-out would discard', () => {
  it('counts unsaved and parked documents, the queue of every browser tab, and files no server holds, live', async () => {
    const db = bindLocalUserDb('user-1');
    const counts: Awaited<ReturnType<typeof readUnsaved>>[] = [];
    const stop = watchLocalUserDb(readUnsaved, { documentIds: [], parked: 0, writes: 0, files: 0 }, (count) => counts.push(count));

    await db.yDocs.bulkAdd([
      { ...document, entityId: 'edited', unsynced: 1 },
      { ...document, entityId: 'saved', unsynced: 0 },
    ]);
    await db.unsaveableYDocs.add({ entityType: 'attachment', entityId: 'parked', ...channel, reason: 'deleted', state: new Uint8Array(), at: 0 });
    await db.meta.bulkAdd([{ key: 'rq', timestamp: 0 }, queue('rq:mut:this-tab', 2), queue('rq:mut:other-tab', 1)]);
    await db.blobs.bulkAdd([
      file('waiting', {}),
      file('waiting', { id: 'waiting:preview', variant: 'preview' }),
      file('kept-here', { uploadStatus: 'local-only' }),
      file('unlinked', { uploadStatus: 'uploaded', cloudKeys: { original: 'key' } }),
      file('linked', { uploadStatus: 'uploaded', cloudKeys: { original: 'key' }, keysLinkedAt: new Date() }),
      file('downloaded', { source: 'download', uploadStatus: 'uploaded' }),
    ]);
    await vi.waitFor(() => expect(counts.at(-1)).toEqual({ documentIds: ['edited'], parked: 1, writes: 3, files: 3 }));

    await (db as Dexie).transaction('rw', db.meta, db.yDocs, async () => {
      await db.meta.delete('rq:mut:other-tab');
      await db.yDocs.update(['attachment', 'edited'], { unsynced: 0 });
    });
    await vi.waitFor(() => expect(counts.at(-1)).toEqual({ documentIds: [], parked: 1, writes: 2, files: 3 }));
    stop();
  });
});
