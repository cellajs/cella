// review:unreviewed

import { describe, expect, it, vi } from 'vitest';
import { resolveListTotal, totalCap } from './list-total';

const rowsOf = (length: number) => Array.from({ length }, (_, index) => ({ id: `row-${index}` }));

/** A client shows a total as the list's count, and `atLeast` as that count or more: it is never above the rows that exist. */
describe('resolveListTotal', () => {
  it('reports the page length of a range fetch without a read of the source', async () => {
    const items = rowsOf(3);
    const getTotal = vi.fn();
    const chunk = { offset: 0, limit: 3, range: { afterSeq: 0, untilSeq: 9 } };

    expect(await resolveListTotal(Promise.resolve(items), { kind: 'counted', getTotal }, chunk)).toEqual({ items, total: 3 });
    expect(getTotal).not.toHaveBeenCalled();
  });

  it.each([
    ['a full page below the cap: the count', 0, 3, 42, 42, 1],
    ['a full page and a count at the cap: exact', 0, 3, totalCap, totalCap, 1],
    ['a full page and a count past the cap: the cap as a lower bound', 0, 3, totalCap + 1, { atLeast: totalCap }, 1],
    ['a short page past the cap: the last, exact without a count', 2 * totalCap, 2, 0, 2 * totalCap + 2, 0],
    ['a full page past the cap: the rows read so far, without a count', totalCap, 3, 0, { atLeast: totalCap + 3 }, 0],
    ['an empty page past the end: the count, whatever the offset', 2 * totalCap, 0, 42, 42, 1],
  ])('counts to the cap and no further: %s', async (_case, offset, held, counted, total, counts) => {
    const items = rowsOf(held);
    const getTotal = vi.fn().mockResolvedValue(counted);

    expect(await resolveListTotal(Promise.resolve(items), { kind: 'counted', getTotal }, { offset, limit: 3 })).toEqual({ items, total });
    expect(getTotal).toHaveBeenCalledTimes(counts);
  });

  it.each([
    ['a full page: the counter, however long the list', 0, 3, 5 * totalCap, 5 * totalCap, 1],
    ['a counter below the rows read: the rows read', 40, 3, 12, 43, 1],
    ['a short page: the last, exact without the counter', 40, 2, 500, 42, 0],
  ])('reads the organization counter without a cap: %s', async (_case, offset, held, counter, total, reads) => {
    const items = rowsOf(held);
    const getTotal = vi.fn().mockResolvedValue(counter);

    expect(await resolveListTotal(Promise.resolve(items), { kind: 'counter', getTotal }, { offset, limit: 3 })).toEqual({ items, total });
    expect(getTotal).toHaveBeenCalledTimes(reads);
  });
});
