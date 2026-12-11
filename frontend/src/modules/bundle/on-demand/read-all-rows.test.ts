// review status:unreviewed

import '~/query/tests/query-client-env';
import { describe, expect, it, vi } from 'vitest';
import { createEntityKeys } from '~/query/lists/create-query-keys';
import { rangeChunkSize, registerEntityQueryKeys } from '~/query/lists/entity-query-registry';

vi.mock('~/utils/wait-for', async (importOriginal) => {
  const actual = await importOriginal<typeof import('~/utils/wait-for')>();
  return { ...actual, waitFor: () => Promise.resolve(), pause: (_ms: number, signal?: AbortSignal) => actual.pause(0, signal) };
});

const { readAllRows } = await import('~/modules/bundle/on-demand/read-all-rows');

type Row = { id: string; seq: number; deletedAt: string | null; publishedAt?: string | null };

/** The server's rows, and a write before each range chunk it serves. */
const server = { rows: [] as Row[], chunksServed: 0, beforeChunk: (_served: number) => {} };

const reset = (rows: Row[]) => {
  Object.assign(server, { rows, chunksServed: 0 });
  server.beforeChunk = () => {};
};

const id = (n: number) => `019a0000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const live = (n: number, seq: number): Row => ({ id: id(n), seq, deletedAt: null });
const nextSeq = () => Math.max(0, ...server.rows.map((row) => row.seq)) + 1;

/** A write that the API commits and CDC stamps: the row moves to the end of the range. */
const touch = (row: Row, deleted = false) => {
  if (deleted) row.deletedAt = '2026-12-01T00:00:00.000Z';
  row.seq = nextSeq();
};

// Mirrors `seqRangeRead`: rows after (`afterSeq`, `afterId`) in (seq, id) order, or past `afterSeq` without an id
registerEntityQueryKeys(createEntityKeys('attachment'), async ({ query: { afterSeq, afterId, untilSeq, maxPageSize } }) => {
  server.beforeChunk(server.chunksServed++);
  const results = server.rows
    .filter((row) => (row.seq > afterSeq || (row.seq === afterSeq && afterId !== undefined && row.id > afterId)) && row.seq <= untilSeq)
    .sort((a, b) => a.seq - b.seq || (a.id < b.id ? -1 : 1))
    .slice(0, maxPageSize)
    .map((row) => ({ ...row }));
  return { results, totalSize: results.length };
});

const scope = { tenantId: 't', organizationId: 'o' };
const ids = (rows: { id: string }[]) => rows.map((row) => row.id).sort();
const liveIds = () => ids(server.rows.filter((row) => row.deletedAt === null));

// An export holds every row the board shows, also a row CDC has not stamped yet, whose `seq` is 0.
describe('readAllRows and rows CDC has not stamped', () => {
  it('reads a row whose seq is 0 through the range read', async () => {
    reset([live(1, 0), live(2, 0), live(3, 7)]);
    expect(ids(await readAllRows('attachment', scope, { signal: new AbortController().signal }))).toEqual([id(1), id(2), id(3)]);
  });

  it('reads every row when more rows are unstamped than one chunk holds, and stamped ones follow', async () => {
    reset([...Array.from({ length: rangeChunkSize + 3 }, (_, n) => live(n, 0)), live(9000, 4), live(9001, 9)]);
    const read = await readAllRows('attachment', scope, { signal: new AbortController().signal });
    expect(read).toHaveLength(rangeChunkSize + 5);
    expect(ids(read)).toEqual(liveIds());
  });

  it('leaves out a draft and an unstamped tombstone', async () => {
    reset([live(1, 0), { ...live(2, 0), publishedAt: null }, { ...live(3, 0), deletedAt: '2026-12-01T00:00:00.000Z' }, live(4, 4)]);
    expect(ids(await readAllRows('attachment', scope, { signal: new AbortController().signal }))).toEqual([id(1), id(4)]);
  });
});

// A read of several chunks meets writes between them: each moves its row past the read's position
describe('readAllRows and writes during the read', () => {
  it('reads a row CDC stamps after the read passed the unstamped rows, and one it stamps before', async () => {
    reset([...Array.from({ length: rangeChunkSize + 2 }, (_, n) => live(n, 0)), live(9000, 5)]);
    server.beforeChunk = (served) => {
      if (served !== 1) return;
      touch(server.rows[1]);
      touch(server.rows[rangeChunkSize + 1]);
    };
    expect(ids(await readAllRows('attachment', scope, { signal: new AbortController().signal }))).toEqual(liveIds());
  });

  it('drops a row deleted after the read passed it', async () => {
    reset([...Array.from({ length: rangeChunkSize }, (_, n) => live(n, n + 1)), live(9000, 0)]);
    server.beforeChunk = (served) => served === 1 && touch(server.rows[3], true);
    const read = ids(await readAllRows('attachment', scope, { signal: new AbortController().signal }));
    expect(read).toEqual(liveIds());
    expect(read).not.toContain(id(3));
    expect(read).toContain(id(9000));
  });
});
