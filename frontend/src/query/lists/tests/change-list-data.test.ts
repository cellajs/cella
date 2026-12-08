import '~/query/tests/query-client-env';
import type { QueryKey } from '@tanstack/react-query';
import { afterEach, describe, expect, it } from 'vitest';
import { writeListChanges } from '~/query/lists/cache-mutations';
import type { ItemData } from '~/query/lists/types';
import { queryClient } from '~/query/query-client';
import type { InfiniteQueryData, QueryData } from '~/query/types';

type Row = ItemData & { name?: string };

const rows = (...ids: string[]): Row[] => ids.map((id) => ({ id }));
const ids = (items: Row[]) => items.map((row) => row.id);

const flatKey: QueryKey = ['task', 'list', 'org-1', 'org-1'];
const pagedKey: QueryKey = ['task', 'list', { orderBy: 'createdAt desc' }];

const infinite = (pages: Row[][], totalSize: number): InfiniteQueryData<Row> => ({
  pages: pages.map((results) => ({ results, totalSize })),
  pageParams: pages.map((_, i) => (i ? `token-${i}` : '')),
});

afterEach(() => queryClient.clear());

// cacheCreate and cacheRemove of every product module, and the realtime splice, write lists through this one.
describe('writeListChanges', () => {
  it('lets a row enter a list once, and moves the total only by rows that enter or leave, on every page', () => {
    queryClient.setQueryData(flatKey, { results: rows('a', 'b'), totalSize: 2 });
    queryClient.setQueryData(pagedKey, infinite([rows('a', 'b'), rows('c')], 3));

    // `b` and `c` are cached already, on the first or a later page: only `x` enters, on one page.
    writeListChanges(flatKey, { remove: [], update: [], create: rows('b', 'x') });
    writeListChanges(pagedKey, { remove: [], update: [], create: rows('c', 'x') });

    expect(queryClient.getQueryData<QueryData<Row>>(flatKey)).toEqual({ results: rows('x', 'a', 'b'), totalSize: 3 });
    const paged = () => queryClient.getQueryData<InfiniteQueryData<Row>>(pagedKey);
    expect(paged()?.pages.map((page) => ids(page.results))).toEqual([['x', 'a', 'b'], ['c']]);
    expect(paged()?.pages.map((page) => page.totalSize)).toEqual([4, 4]);

    // `y` was never cached: a remove counts only the rows that were.
    writeListChanges(flatKey, { remove: rows('a', 'y'), update: [], create: [] });
    writeListChanges(pagedKey, { remove: rows('c', 'y'), update: [], create: [] });

    expect(queryClient.getQueryData<QueryData<Row>>(flatKey)).toEqual({ results: rows('x', 'b'), totalSize: 2 });
    expect(paged()?.pages.map((page) => ids(page.results))).toEqual([['x', 'a', 'b'], []]);
    expect(paged()?.pages.map((page) => page.totalSize)).toEqual([3, 3]);
  });
});
