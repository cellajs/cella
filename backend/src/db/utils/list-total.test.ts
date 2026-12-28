// review:unreviewed

import { describe, expect, it, vi } from 'vitest';
import { resolveListTotal, totalCap } from './list-total';

const rowsOf = (length: number) => Array.from({ length }, (_, index) => ({ id: `row-${index}` }));

/** A client shows `total` as the list's count, and with `totalCapped` as that count or more: it is never above the rows that exist. */
describe('resolveListTotal', () => {
  it('reports page length without a total source', async () => {
    const items = rowsOf(3);

    expect(await resolveListTotal(Promise.resolve(items), { kind: 'pageLength' }, { offset: 0, limit: 3 })).toEqual({ items, total: 3 });
  });

  it.each([
    ['a full page below the cap: the count', 0, 3, 42, { total: 42 }, 1],
    ['a full page and a count at the cap: exact', 0, 3, totalCap, { total: totalCap }, 1],
    ['a full page and a count past the cap: capped', 0, 3, totalCap + 1, { total: totalCap, totalCapped: true }, 1],
    ['a short page past the cap: the last, exact without a count', 2 * totalCap, 2, 0, { total: 2 * totalCap + 2 }, 0],
    ['a full page past the cap: the rows read so far, without a count', totalCap, 3, 0, { total: totalCap + 3, totalCapped: true }, 0],
    ['an empty page past the end: the count, whatever the offset', 2 * totalCap, 0, 42, { total: 42 }, 1],
  ])('counts to the cap and no further: %s', async (_case, offset, held, counted, total, counts) => {
    const items = rowsOf(held);
    const getTotal = vi.fn().mockResolvedValue(counted);

    expect(await resolveListTotal(Promise.resolve(items), { kind: 'counted', getTotal }, { offset, limit: 3 })).toEqual({ items, ...total });
    expect(getTotal).toHaveBeenCalledTimes(counts);
  });
});
