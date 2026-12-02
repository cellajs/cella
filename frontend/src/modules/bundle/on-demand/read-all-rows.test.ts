import '~/query/tests/query-client-env';
import { describe, expect, it, vi } from 'vitest';
import { createEntityKeys } from '~/query/basic/create-query-keys';
import { registerEntityQueryKeys } from '~/query/basic/entity-query-registry';

vi.mock('~/utils/wait-for', () => ({ waitFor: () => Promise.resolve() }));

const { readAllRows } = await import('~/modules/bundle/on-demand/read-all-rows');

type Row = { id: string; seq: number; deletedAt: string | null; publishedAt?: string | null };

/**
 * The server's rows, how many a list page holds (the server caps a page whatever the reader asks), rows each list page
 * leaves out, and writes: before each list page it serves, before the list's total, and before each range chunk.
 */
const server = {
  rows: [] as Row[],
  pageSize: 1000,
  dropFromList: 0,
  listPagesServed: 0,
  rangeChunksServed: 0,
  beforeListPage: (_served: number) => {},
  beforeTotal: () => {},
  beforeRangeChunk: (_served: number) => {},
};

const reset = (rows: Row[]) => {
  Object.assign(server, { rows, pageSize: 1000, dropFromList: 0, listPagesServed: 0, rangeChunksServed: 0 });
  server.beforeListPage = () => {};
  server.beforeTotal = () => {};
  server.beforeRangeChunk = () => {};
};

const id = (n: number) => `019a0000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const live = (n: number, seq: number): Row => ({ id: id(n), seq, deletedAt: null });
const stamped = (count: number) => Array.from({ length: count }, (_, n) => live(n, n + 1));
const nextSeq = () => Math.max(0, ...server.rows.map((row) => row.seq)) + 1;

/** A delete as the API commits it and CDC stamps it: the row leaves the list and its tombstone moves to the end of the range. */
const remove = (row: Row) => {
  row.deletedAt = '2026-12-01T00:00:00.000Z';
  row.seq = nextSeq();
};

// The server's two reads: a range by `gt(seq, afterSeq)`, which never answers seq 0, and the plain list of live rows,
// oldest first, as `readListPage` pages it, its token unsealed: a page by token starts after the previous page's last
// row, and says `positionLost` unless it finds the previous page's last two rows side by side just before its offset
registerEntityQueryKeys(
  'attachment',
  createEntityKeys('attachment'),
  async ({ query }) => {
    server.beforeRangeChunk(server.rangeChunksServed++);
    const results = server.rows
      .filter((row) => row.seq > query.afterSeq && row.seq <= query.untilSeq)
      .sort((a, b) => a.seq - b.seq || (a.id < b.id ? -1 : 1))
      .slice(0, query.maxPageSize)
      .map((row) => ({ ...row }));
    return { results, totalSize: results.length };
  },
  async ({ query: { maxPageSize: asked, skip = 0, pageToken } }) => {
    if (asked > 1) server.beforeListPage(server.listPagesServed++);
    else server.beforeTotal();
    const listed = server.rows.filter((row) => row.deletedAt === null).sort((a, b) => (a.id < b.id ? -1 : 1));
    const maxPageSize = Math.min(asked, server.pageSize);
    const position: { offset: number; anchors: string[] } = pageToken ? JSON.parse(pageToken) : { offset: 0, anchors: [] };
    const reach = skip || !position.anchors.length ? 0 : Math.min(10, position.offset);
    const start = position.offset + skip - reach;
    const items = listed.slice(start, start + reach + maxPageSize + 1);
    const lookBack = items.slice(0, reach);
    const anchorIndex = lookBack.findLastIndex((row) => position.anchors.includes(row.id));
    const from = anchorIndex >= 0 ? anchorIndex + 1 : reach;
    const firstAnchor = anchorIndex - position.anchors.length + 1;
    const placed = anchorIndex >= 0 && position.anchors.every((rowId, index) => lookBack[firstAnchor + index]?.id === rowId);
    const positionLost = reach > 0 && !placed;
    const page = items.slice(from, from + maxPageSize + 1);
    const results = page.slice(0, maxPageSize);
    const next = { offset: start + from + results.length, anchors: results.slice(-2).map((row) => row.id) };
    return {
      results: results.slice(server.dropFromList).map((row) => ({ ...row })),
      totalSize: listed.length,
      ...(page.length > maxPageSize && { nextPageToken: JSON.stringify(next) }),
      ...(positionLost && { positionLost: true as const }),
    };
  },
);

const scope = { tenantId: 't', organizationId: 'o' };
const ids = (rows: { id: string }[]) => rows.map((row) => row.id).sort();
const liveIds = () => ids(server.rows.filter((row) => row.deletedAt === null));

// An export must hold every row the board shows: CDC stamps `seq` after the commit, and a row it has not stamped yet holds 0.
describe('readAllRows and rows CDC has not stamped', () => {
  it('reads a row whose seq is 0 through the plain list', async () => {
    reset([live(1, 0), live(2, 0), live(3, 7)]);
    expect(ids(await readAllRows('attachment', scope))).toEqual([id(1), id(2), id(3)]);
  });

  it('reads every row when none is stamped, over several list pages', async () => {
    reset(Array.from({ length: 7 }, (_, index) => live(index + 1, 0)));
    server.pageSize = 2;
    expect(ids(await readAllRows('attachment', scope))).toEqual(liveIds());
  });

  it("counts the reader's own draft, which the list holds, without exporting it", async () => {
    reset([live(1, 0), { ...live(2, 0), publishedAt: null }, live(3, 4)]);
    expect(ids(await readAllRows('attachment', scope))).toEqual([id(1), id(3)]);
  });

  it('reads no list when the range read holds every row', async () => {
    reset(stamped(2500));
    expect(await readAllRows('attachment', scope)).toHaveLength(2500);
    expect(server.listPagesServed).toBe(0);
    // Three chunks, then one more from where they ended
    expect(server.rangeChunksServed).toBe(4);
  });

  it('keeps an unstamped row at a page edge when a row of an earlier page is deleted while the list is read', async () => {
    reset(Array.from({ length: 2500 }, (_, n) => live(n, n === 1000 ? 0 : n + 1)));
    server.beforeListPage = (served) => served === 1 && remove(server.rows[5]);
    const progress: number[] = [];
    const read = await readAllRows('attachment', scope, { onProgress: (rows) => progress.push(rows) });
    expect(read.some((row) => row.id === id(1000))).toBe(true);
    expect(progress.at(-1)).toBe(2500);
    expect(progress).toEqual([...progress].sort((a, b) => a - b));
    // Three range chunks, one more after the total, and one call per list page
    expect(progress).toHaveLength(4 + server.listPagesServed);
  });

  // The list pass pages as the table does: rows leaving the list before its position shift a page past the unstamped row
  it('keeps an unstamped row past a page that 25 rows leaving the list shift', async () => {
    reset(Array.from({ length: 2500 }, (_, n) => live(n, n === 1005 ? 0 : n + 1)));
    server.beforeListPage = (served) => {
      if (served === 1) for (const row of server.rows.slice(100, 125)) remove(row);
    };
    expect((await readAllRows('attachment', scope)).some((row) => row.id === id(1005))).toBe(true);
  });

  it('refuses to return short when the list keeps answering fewer rows than it counts', async () => {
    reset([live(1, 0), live(2, 0), live(3, 0)]);
    server.dropFromList = 1;
    await expect(readAllRows('attachment', scope)).rejects.toMatchObject({ name: 'IncompleteReadError' });
  });
});

// The list's total counts the rows live when it is read; the range rows must be compared against the same moment
describe('readAllRows and writes around the list total', () => {
  it('finds an unstamped row when a row the range read holds is deleted before the total', async () => {
    reset([...stamped(500), live(9000, 0)]);
    server.beforeTotal = () => remove(server.rows[3]);
    const read = ids(await readAllRows('attachment', scope));
    expect(read).toEqual(liveIds());
    expect(read).toContain(id(9000));
    expect(read).not.toContain(id(3));
  });

  it('finds an unstamped row when a row is created after the total', async () => {
    reset([...stamped(500), live(9000, 0)]);
    server.beforeRangeChunk = (served) => served === 1 && server.rows.push(live(9001, nextSeq()));
    const read = ids(await readAllRows('attachment', scope));
    expect(read).toEqual(liveIds());
    expect(read).toContain(id(9000));
  });

  it('reads the list, and holds no deleted row, when a row is deleted after the total', async () => {
    reset(stamped(500));
    server.beforeRangeChunk = (served) => served === 1 && remove(server.rows[3]);
    expect(ids(await readAllRows('attachment', scope))).toEqual(liveIds());
    expect(server.listPagesServed).toBeGreaterThan(0);
  });
});
