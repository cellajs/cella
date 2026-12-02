import { describe, expect, it, vi } from 'vitest';
import { ApiError } from '~/lib/api';
import type { PageRequest } from '~/query/basic/fetch-all-pages';
import { readWholeList } from '~/query/basic/read-whole-list';
import type { QueryData } from '~/query/types';

vi.mock('~/utils/wait-for', () => ({ waitFor: () => Promise.resolve() }));

type Row = { id: string };
type Page<T> = QueryData<T> & { positionLost?: true };

const rowsOf = (count: number, prefix = 'row') => Array.from({ length: count }, (_, i) => ({ id: `${prefix}-${String(i).padStart(5, '0')}` }));

/**
 * One page as the backend's `readListPage` (backend/src/utils/list-page.ts) serves it, its token unsealed: a page read
 * by token starts after the last of the previous page's last two rows it finds in the 10 rows before the token's
 * offset, and sets `positionLost` unless it finds both there, next to each other and in their order; a page read by
 * `skip` has no anchor. `cap` is the list's largest page.
 */
const servePage = <T extends Row>(list: T[], { maxPageSize: asked, skip = 0, pageToken }: PageRequest, cap: number): Page<T> => {
  const maxPageSize = Math.min(asked, cap);
  const position: { offset: number; anchors: string[] } = pageToken ? JSON.parse(pageToken) : { offset: 0, anchors: [] };
  const reach = skip || !position.anchors.length ? 0 : Math.min(10, position.offset);
  const start = position.offset + skip - reach;
  const items = list.slice(start, start + reach + maxPageSize + 1);
  const lookBack = items.slice(0, reach);
  const anchorIndex = lookBack.findLastIndex((row) => position.anchors.includes(row.id));
  const from = anchorIndex >= 0 ? anchorIndex + 1 : reach;
  const firstAnchor = anchorIndex - position.anchors.length + 1;
  const placed = anchorIndex >= 0 && position.anchors.every((id, index) => lookBack[firstAnchor + index]?.id === id);
  const page = items.slice(from, from + maxPageSize + 1);
  const results = page.slice(0, maxPageSize);
  const next = { offset: start + from + results.length, anchors: results.slice(-2).map(({ id }) => id) };
  return {
    results,
    totalSize: list.length,
    ...(page.length > maxPageSize && { nextPageToken: JSON.stringify(next) }),
    ...(reach > 0 && !placed && { positionLost: true as const }),
  };
};

/**
 * The backend over `list`: `cap` its largest page, `reportedTotal` a total that is not the list's length, `signal: false`
 * an endpoint that never sets `positionLost`, and `beforePage(served, list, previous)` a write between page reads that
 * sees the rows of the page before.
 */
function backend(
  list: Row[],
  {
    cap = 1000,
    reportedTotal,
    signal = true,
    beforePage = () => {},
  }: { cap?: number; reportedTotal?: number; signal?: boolean; beforePage?: (served: number, list: Row[], previous: Row[]) => void } = {},
) {
  let served = 0;
  let previous: Row[] = [];
  return vi.fn(async (request: PageRequest): Promise<Page<Row>> => {
    beforePage(served++, list, previous);
    const { positionLost, ...page } = servePage(list, request, cap);
    previous = page.results;
    return { ...page, ...(reportedTotal !== undefined && { totalSize: reportedTotal }), ...(signal && positionLost && { positionLost }) };
  });
}

const read = <T>(fetchPage: (page: PageRequest) => Promise<Page<T>>, signal?: AbortSignal) => readWholeList(fetchPage, { list: 'row', signal });

/** Rows live at the start and at the end of a read that it lacks: rows it had to hold. */
const missed = (start: Row[], end: Row[], held: Row[]) => {
  const live = new Set(end.map(({ id }) => id));
  const got = new Set(held.map(({ id }) => id));
  return start.filter(({ id }) => live.has(id) && !got.has(id)).map(({ id }) => id);
};

/** A read's rows, or the name it failed by. */
const outcome = async <T>(fetchPage: (page: PageRequest) => Promise<Page<T>>) => {
  try {
    return { rows: await read(fetchPage) };
  } catch (error) {
    return { error: (error as Error).name };
  }
};

const moveRow = (list: Row[], id: string, to: number) => {
  const [row] = list.splice(
    list.findIndex((candidate) => candidate.id === id),
    1,
  );
  list.splice(to, 0, row);
};

// What a table CSV and an export save: every row the list holds, or nothing.
describe('readWholeList', () => {
  it('reads every row once, in order, one page after the other by token, in pages the backend reads whole', async () => {
    for (const total of [9500, 1000, 1, 0]) {
      const all = rowsOf(total);
      const endpoint = backend(all);
      let inFlight = 0;
      let mostInFlight = 0;
      const fetchPage = async (page: PageRequest) => {
        mostInFlight = Math.max(mostInFlight, ++inFlight);
        const answer = await endpoint(page);
        inFlight--;
        return answer;
      };
      expect(await read(fetchPage)).toEqual(all);
      expect(endpoint.mock.calls.every(([{ maxPageSize, skip }]) => maxPageSize <= 1000 && !skip)).toBe(true);
      expect(mostInFlight).toBeLessThanOrEqual(1);
    }
  });

  it('reads a list that stays put in one pass', async () => {
    const endpoint = backend(rowsOf(2500));
    expect(await read(endpoint)).toHaveLength(2500);
    expect(endpoint).toHaveBeenCalledTimes(3);
  });

  it('reads on past a total that trails the list, and through a list whose largest page is below the one asked for', async () => {
    const all = rowsOf(3000);
    expect(await read(backend(all, { reportedTotal: 1001 }))).toEqual(all);
    expect(await read(backend(all, { cap: 100 }))).toEqual(all);
  });

  it('keeps every row when a row before the page being read is deleted, in one pass', async () => {
    const all = rowsOf(3000);
    const deleted = backend([...all], { beforePage: (served, list) => served === 1 && list.splice(5, 1) });
    expect(await read(deleted)).toEqual(all);
    expect(deleted).toHaveBeenCalledTimes(3);
  });

  it('reads the list again when rows that entered before its position push the rows it anchors on past the look-back', async () => {
    const original = rowsOf(3000);
    const endpoint = backend([...original], { beforePage: (served, list) => served === 1 && list.unshift(...rowsOf(25, 'new')) });
    expect(missed(original, original, await read(endpoint))).toEqual([]);
    // A pass that lost its place, and a quiet one
    expect(endpoint).toHaveBeenCalledTimes(8);
  });

  it('reads a list that names no page token by skip, one page at a time', async () => {
    const all = rowsOf(2500);
    const tokenless = vi.fn(async (page: PageRequest) => {
      const { nextPageToken: _, ...answer } = await backend(all)(page);
      return answer;
    });
    expect(await read(tokenless)).toEqual(all);
    expect(tokenless.mock.calls.map(([{ skip }]) => skip ?? 0)).toEqual([0, 1000, 2000]);
  });

  it('stops at a short page under a total far above the list, reads the list again, and refuses to return short', async () => {
    const endpoint = backend(rowsOf(1500), { reportedTotal: 10_000_000 });
    await expect(read(endpoint)).rejects.toMatchObject({ name: 'IncompleteReadError', list: 'row' });
    // Four passes of two pages
    expect(endpoint).toHaveBeenCalledTimes(8);
  });

  it('keeps a row a page answers twice once, with its last read', async () => {
    const fetchPage = vi.fn(
      async ({ pageToken }: PageRequest): Promise<QueryData<Row & { read?: number }>> =>
        pageToken
          ? { results: [{ id: 'b', read: 2 }, { id: 'c' }], totalSize: 3 }
          : { results: [{ id: 'a' }, { id: 'b' }], totalSize: 3, nextPageToken: 'next' },
    );
    expect(await read(fetchPage)).toEqual([{ id: 'a' }, { id: 'b', read: 2 }, { id: 'c' }]);
  });

  it('returns the rows `keep` picks, and counts the others toward the total', async () => {
    const all = rowsOf(2500);
    const kept = await readWholeList(backend(all), { list: 'row', keep: ({ id }) => id.endsWith('7') });
    expect(kept).toEqual(all.filter(({ id }) => id.endsWith('7')));
  });

  // A list's paging seen by an export while others work in it: single rows leave, ahead of the read and behind it
  it('reads a 20-page list in one pass, losing no row, while a row leaves before each page', async () => {
    const start = rowsOf(20_000);
    const list = [...start];
    const endpoint = backend(list, {
      beforePage: (served, rows) => {
        if (served === 0) return;
        rows.splice(served * 1000 + 500, 1);
        rows.splice(served * 1000 - 500, 1);
      },
    });
    const rows = await read(endpoint);
    expect(missed(start, list, rows)).toEqual([]);
    expect(endpoint).toHaveBeenCalledTimes(20);
  });

  // A page token looks back 10 rows for the previous page's last two: with either of them past that, the page has lost its place
  it.each([
    [8, 1],
    [9, 2],
    [25, 2],
  ])('holds every live row when %i rows of a read page leave the list, in %i passes', async (removed, passes) => {
    const start = rowsOf(3000);
    const list = [...start];
    const endpoint = backend(list, { beforePage: (served, rows) => served === 1 && rows.splice(100, removed) });
    expect(missed(start, list, await read(endpoint))).toEqual([]);
    expect(endpoint).toHaveBeenCalledTimes(3 * passes);
  });

  // The cases the reviews found, each read right now or failed by name
  it.each([
    ["the previous page's last two rows leave", (served: number, rows: Row[]) => served === 1 && rows.splice(998, 2)],
    [
      '25 rows that leave, return, and leave again',
      (served: number, rows: Row[], start: Row[]) => {
        if (served === 1 || served === 4) rows.splice(100, 25);
        if (served === 3) rows.splice(100, 0, ...start.slice(100, 125));
      },
    ],
    [
      'the last two rows of a page that leave, return, and leave again',
      (served: number, rows: Row[], start: Row[]) => {
        if (served === 1 || served === 4) rows.splice(998, 2);
        if (served === 3) rows.splice(998, 0, ...start.slice(998, 1000));
      },
    ],
    [
      'a reorder, then rows created at the top that leave again',
      (served: number, rows: Row[]) => {
        if (served === 1) rows.push(...rows.splice(100, 25));
        if (served === 3) rows.unshift(...rowsOf(25, 'new'));
        if (served === 4) rows.splice(0, 25);
      },
    ],
    [
      "three rows of a page leave and the page's last row moves two rows on, inside the look-back",
      (served: number, rows: Row[], _start: Row[], previous: Row[]) => {
        if (served !== 1) return;
        for (const row of previous.slice(0, 3)) rows.splice(rows.indexOf(row), 1);
        const last = previous[previous.length - 1];
        moveRow(rows, last.id, rows.indexOf(last) + 2);
      },
    ],
    [
      "three rows of a page leave and the page's second-to-last row moves past its last",
      (served: number, rows: Row[], _start: Row[], previous: Row[]) => {
        if (served !== 1) return;
        for (const row of previous.slice(0, 3)) rows.splice(rows.indexOf(row), 1);
        const secondToLast = previous[previous.length - 2];
        moveRow(rows, secondToLast.id, rows.indexOf(secondToLast) + 3);
      },
    ],
    [
      "the page's last two rows move further on and two rows are created at the end",
      (served: number, rows: Row[], _start: Row[], previous: Row[]) => {
        if (served !== 1) return;
        for (const row of previous.slice(-2)) moveRow(rows, row.id, 1002);
        rows.push({ id: 'new-1' }, { id: 'new-2' });
      },
    ],
    [
      'a row the read has not reached moves onto a read page while a row is created further on',
      (served: number, rows: Row[]) => {
        if (served !== 1) return;
        moveRow(rows, 'row-02500', 10);
        rows.splice(2000, 0, { id: 'new-1' });
      },
    ],
  ])('reads right, or fails by name, when %s', async (_name, write) => {
    const start = rowsOf(3000);
    const list = [...start];
    const result = await outcome(backend(list, { beforePage: (served, rows, previous) => write(served, rows, start, previous) }));
    if ('error' in result) expect(result.error).toMatch(/^(ShiftedReadError|IncompleteReadError)$/);
    else expect(missed(start, list, result.rows)).toEqual([]);
  });

  // In creation order a new row lands past the read; newest first it lands on a page the read has passed
  it('reads oldest first in one pass while each pass sees a row created and one removed, and fails by name newest first', async () => {
    const run = async (create: (rows: Row[], row: Row) => void) => {
      let made = 0;
      const endpoint = backend(rowsOf(3000), {
        beforePage: (served, rows) => {
          if (served % 3 !== 1) return;
          create(rows, { id: `new-${made++}` });
          rows.splice(2500, 1);
        },
      });
      const result = await outcome(endpoint);
      return { error: 'error' in result ? result.error : null, requests: endpoint.mock.calls.length };
    };
    expect(await run((rows, row) => rows.push(row))).toEqual({ error: null, requests: 3 });
    expect((await run((rows, row) => rows.unshift(row))).error).toMatch(/^(ShiftedReadError|IncompleteReadError)$/);
  });

  it('fails, named, when every pass loses its place', async () => {
    const list = rowsOf(3000);
    const endpoint = backend(list, { beforePage: (served, rows) => served % 3 === 1 && rows.splice(100, 25) });
    await expect(read(endpoint)).rejects.toMatchObject({ name: 'ShiftedReadError', list: 'row' });
    expect(endpoint).toHaveBeenCalledTimes(12);
  });

  it('judges a list whose pages never carry positionLost by its count alone', async () => {
    const start = rowsOf(3000);
    const list = [...start];
    const endpoint = backend(list, { signal: false, beforePage: (served, rows) => served === 1 && rows.splice(100, 25) });
    expect(await read(endpoint)).toHaveLength(2975);
    expect(endpoint).toHaveBeenCalledTimes(3);
  });

  it('reports progress that never goes back across passes', async () => {
    const progress: number[] = [];
    const list = rowsOf(2500);
    const endpoint = backend(list, { beforePage: (served, rows) => served === 1 && rows.splice(998, 2) });
    await readWholeList(endpoint, { list: 'row', onProgress: (rows) => progress.push(rows) });
    expect(progress).toEqual([1000, 2000, 2498, 2498, 2498, 2498]);
  });

  it('vouches for rows without an id by the count alone', async () => {
    const rows = [{ name: 'a' }, { name: 'b' }];
    const list =
      (totalSize: number) =>
      async ({ skip = 0 }: PageRequest) => ({ results: skip ? [] : rows, totalSize });
    expect(await readWholeList(list(2), { list: 'row' })).toEqual(rows);
    await expect(readWholeList(list(3), { list: 'row' })).rejects.toMatchObject({ name: 'IncompleteReadError' });
  });

  it('waits out a rate limit and reads on, and stops at once when the signal aborts', async () => {
    const all = rowsOf(3);
    const endpoint = backend(all);
    let refused = false;
    const limited = async (page: PageRequest) => {
      if (!refused) {
        refused = true;
        throw new ApiError({ status: 429, retryAfter: 1 });
      }
      return endpoint(page);
    };
    expect(await read(limited)).toEqual(all);

    const controller = new AbortController();
    controller.abort(new DOMException('stopped', 'AbortError'));
    await expect(read(endpoint, controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
  });
});

type KeyedRow = Row & { key: number };

const mulberry32 = (seed: number) => {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

/** Puts `row` where its key sorts it, the id breaking a tie. */
const insertSorted = (list: KeyedRow[], row: KeyedRow) => {
  let low = 0;
  let high = list.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (list[middle].key < row.key || (list[middle].key === row.key && list[middle].id < row.id)) low = middle + 1;
    else high = middle;
  }
  list.splice(low, 0, row);
};

type Write = 'create' | 'remove' | 'removeMany' | 'moveFar' | 'moveNear';

/**
 * One seeded read of 600 rows in pages of 50 while `rate` writes, of the kinds `mix` weighs, land between page reads. In
 * creation order a row is created past the end and never moves; in a changing order rows are created anywhere and move.
 */
async function churnRead(seed: number, rate: number, mix: Partial<Record<Write, number>>, creationOrder: boolean) {
  const random = mulberry32(seed);
  const start: KeyedRow[] = Array.from({ length: 600 }, (_, key) => ({ id: `row-${String(key).padStart(5, '0')}`, key }));
  const list = [...start];
  const moved = new Set<string>();
  const created = new Set<string>();
  const kinds = Object.entries(mix) as [Write, number][];
  const weight = kinds.reduce((sum, [, share]) => sum + share, 0);
  const write = () => {
    const roll = random() * weight;
    let kind = kinds[0][0];
    let reached = 0;
    for (const [candidate, share] of kinds) {
      reached += share;
      if (roll < reached) {
        kind = candidate;
        break;
      }
    }
    const at = Math.floor(random() * list.length);
    const lowest = list[0]?.key ?? 0;
    const highest = list[list.length - 1]?.key ?? 0;
    if (kind === 'create') {
      const id = `new-${created.size}`;
      created.add(id);
      insertSorted(list, { id, key: creationOrder ? highest + 1 : lowest + random() * (highest - lowest) });
    } else if (kind === 'remove') list.splice(at, 1);
    else if (kind === 'removeMany') list.splice(at, 12);
    else {
      const [row] = list.splice(at, 1);
      moved.add(row.id);
      const near = list[Math.max(0, Math.min(list.length - 1, at + Math.round((random() * 2 - 1) * 20)))]?.key ?? 0;
      insertSorted(list, { ...row, key: kind === 'moveFar' ? lowest + random() * (highest - lowest) : near + random() - 0.5 });
    }
  };
  let served = 0;
  // A plain counter: a spy keeps every answer, which a few hundred reads make heavy
  const fetchPage = async (request: PageRequest) => {
    if (served++ > 0) for (let budget = rate; budget > 0; budget--) if (random() < budget) write();
    return servePage(list, request, 50);
  };
  const result = await outcome(fetchPage);
  const live = new Set(list.map(({ id }) => id));
  const steady = start.filter(({ id }) => live.has(id));
  return { result, steady, moved, created, startIds: new Set(start.map(({ id }) => id)), requests: served };
}

// Exports read in creation order: a row keeps its place, a new one lands past the read, and a removal can only shift
// what was read. In an order a write changes, a moved row can slip behind the read without any page noticing.
describe('readWholeList under random writes', () => {
  const runs = 100;

  it('lacks no row live throughout and holds no row that never was, in creation order, failing by name only under heavy churn', async () => {
    const failures: Record<string, number> = {};
    for (const [label, rate, mix] of [
      ['light', 0.25, { create: 2, remove: 2 }],
      ['busy', 1, { create: 2, remove: 2 }],
      ['heavy', 4, { create: 2, remove: 2, removeMany: 1 }],
    ] as const) {
      failures[label] = 0;
      for (let run = 0; run < runs; run++) {
        const { result, steady, created, startIds } = await churnRead(run * 7919 + rate * 100, rate, mix, true);
        if ('error' in result) {
          failures[label]++;
          continue;
        }
        const held = new Set(result.rows.map(({ id }) => id));
        expect(steady.filter(({ id }) => !held.has(id))).toEqual([]);
        expect([...held].filter((id) => !startIds.has(id) && !created.has(id))).toEqual([]);
      }
    }
    expect(failures).toMatchObject({ light: 0, busy: 0 });
  });

  it('lacks no row live throughout that did not move, in an order writes change', async () => {
    for (const rate of [0.25, 1, 4]) {
      for (let run = 0; run < runs; run++) {
        const { result, steady, moved } = await churnRead(run * 104729 + rate * 100, rate, { create: 1, remove: 1, moveFar: 1, moveNear: 1 }, false);
        if ('error' in result) continue;
        const held = new Set(result.rows.map(({ id }) => id));
        expect(steady.filter(({ id }) => !held.has(id) && !moved.has(id))).toEqual([]);
      }
    }
  });
});
