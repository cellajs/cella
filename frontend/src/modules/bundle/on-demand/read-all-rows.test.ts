// review:unreviewed

import '~/query/tests/query-client-env';
import { describe, expect, it, vi } from 'vitest';
import { createEntityKeys } from '~/query/lists/create-query-keys';
import { rangeChunkSize, registerEntityQueryKeys } from '~/query/lists/entity-query-registry';

vi.mock('~/utils/waits', async (importOriginal) => {
  const actual = await importOriginal<typeof import('~/utils/waits')>();
  return { ...actual, pause: (_ms: number, signal?: AbortSignal) => actual.pause(0, signal) };
});

const { readAllRows } = await import('~/modules/bundle/on-demand/read-all-rows');

interface Row {
  id: string;
  seq: number;
  deletedAt: string | null;
  publishedAt?: string | null;
}

/** The server's rows, and a write before each range chunk it serves. */
const server = { rows: [] as Row[], chunksServed: 0, beforeChunk: (_served: number) => {} };

const reset = (rows: Row[]) => {
  Object.assign(server, { rows, chunksServed: 0 });
  server.beforeChunk = () => {};
};

const id = (n: number) => `019a0000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const existing = (n: number, seq: number): Row => ({ id: id(n), seq, deletedAt: null });
/** A row CDC has not sequenced: the database gave it a seq of its own below 0. */
const unsequenced = (n: number): Row => existing(n, -(n + 1));
const nextSeq = () => Math.max(0, ...server.rows.map((row) => row.seq)) + 1;

/** A write that the API commits and CDC sequences: the row moves to the end of the range. */
const touch = (row: Row, deleted = false) => {
  if (deleted) row.deletedAt = '2026-12-01T00:00:00.000Z';
  row.seq = nextSeq();
};

// Mirrors `seqRangeFetch`: the rows in (`afterSeq`, `untilSeq`], in (seq, id) order
registerEntityQueryKeys(createEntityKeys('attachment'), async ({ query: { afterSeq, untilSeq, maxPageSize } }) => {
  server.beforeChunk(server.chunksServed++);
  const results = server.rows
    .filter((row) => row.seq > afterSeq && row.seq <= untilSeq)
    .sort((a, b) => a.seq - b.seq || (a.id < b.id ? -1 : 1))
    .slice(0, maxPageSize)
    .map((row) => ({ ...row }));
  return { results, totalSize: results.length };
});

const scope = { tenantId: 't', organizationId: 'o' };
const ids = (rows: { id: string }[]) => rows.map((row) => row.id).sort();
const liveIds = () => ids(server.rows.filter((row) => row.deletedAt === null));

// An export holds every row the board shows, also a row CDC has not sequenced yet, whose `seq` is below 0.
describe('readAllRows and rows CDC has not sequenced', () => {
  it('reads a row whose seq is below 0 through the range fetch', async () => {
    reset([unsequenced(1), unsequenced(2), existing(3, 7)]);
    expect(ids(await readAllRows('attachment', scope, { signal: new AbortController().signal }))).toEqual([id(1), id(2), id(3)]);
  });

  it('reads every row when more rows are unsequenced than one chunk holds, and sequenced ones follow', async () => {
    reset([...Array.from({ length: rangeChunkSize + 3 }, (_, n) => unsequenced(n)), existing(9000, 4), existing(9001, 9)]);
    const read = await readAllRows('attachment', scope, { signal: new AbortController().signal });
    expect(read).toHaveLength(rangeChunkSize + 5);
    expect(ids(read)).toEqual(liveIds());
  });

  it('reads rows that share a seq when a chunk ends between them', async () => {
    reset([
      ...Array.from({ length: rangeChunkSize - 1 }, (_, n) => unsequenced(n)),
      existing(8000, 0),
      existing(8001, 0),
      existing(8002, 0),
      existing(9000, 4),
    ]);
    expect(ids(await readAllRows('attachment', scope, { signal: new AbortController().signal }))).toEqual(liveIds());
  });

  it('leaves out a draft and an unsequenced tombstone', async () => {
    reset([unsequenced(1), { ...unsequenced(2), publishedAt: null }, { ...unsequenced(3), deletedAt: '2026-12-01T00:00:00.000Z' }, existing(4, 4)]);
    expect(ids(await readAllRows('attachment', scope, { signal: new AbortController().signal }))).toEqual([id(1), id(4)]);
  });
});

// A read of several chunks meets writes between them: each moves its row past the read's position
describe('readAllRows and writes during the read', () => {
  it('reads a row CDC sequences after the read passed the unsequenced rows, and one it sequences before', async () => {
    reset([...Array.from({ length: rangeChunkSize + 2 }, (_, n) => unsequenced(n)), existing(9000, 5)]);
    server.beforeChunk = (served) => {
      if (served !== 1) return;
      touch(server.rows[1]);
      touch(server.rows[rangeChunkSize + 1]);
    };
    expect(ids(await readAllRows('attachment', scope, { signal: new AbortController().signal }))).toEqual(liveIds());
  });

  it('drops a row deleted after the read passed it', async () => {
    reset([...Array.from({ length: rangeChunkSize }, (_, n) => existing(n, n + 1)), unsequenced(9000)]);
    server.beforeChunk = (served) => served === 1 && touch(server.rows[3], true);
    const read = ids(await readAllRows('attachment', scope, { signal: new AbortController().signal }));
    expect(read).toEqual(liveIds());
    expect(read).not.toContain(id(3));
    expect(read).toContain(id(9000));
  });
});
