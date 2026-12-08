import '~/query/tests/query-client-env';
import { InfiniteQueryObserver, infiniteQueryOptions, QueryClient, type QueryKey, QueryObserver, queryOptions } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cacheCreate, cacheRemove, cacheUpdate } from '~/query/basic/cache-mutations';
import { createEntityKeys } from '~/query/basic/create-query-keys';
import { registerEntityQueryKeys } from '~/query/basic/entity-query-registry';
import { tokenPaging } from '~/query/basic/infinite-query-options';
import { syncedListOptions } from '~/query/basic/synced-list-options';
import { queryClient } from '~/query/query-client';
import { syncStore } from '~/query/realtime/sync-store';
import type { QueryData } from '~/query/types';

vi.mock('~/query/query-client', () => ({ queryClient: new QueryClient() }));

type Row = { id: string; name: string; seq: number; organizationId: string; deletedAt: string | null };

// The registry only needs an EntityType-shaped string; 'attachment' exists in every config.
const keys = createEntityKeys<{ q: string; orderBy?: string }>('attachment');
const scope = { organizationId: 'org-1', tenantId: 'tenant-1' };
const homeKey = keys.list.home(scope.organizationId);
const row = (id: string, name: string, seq = 1, deletedAt: string | null = null): Row => ({
  id,
  name,
  seq,
  deletedAt,
  organizationId: scope.organizationId,
});
const list = (...results: Row[]): QueryData<Row> => ({ results, totalSize: results.length });
const names = (data: unknown) => (data as { results: Row[] } | undefined)?.results.map(({ id, name }) => `${id}:${name}`).sort();

let rangeRows: Row[] = [];
registerEntityQueryKeys(keys, async () => list(...rangeRows));

/** A read that answers when the test calls `answer`; `started` resolves once the query called it. */
function heldRead() {
  let answer!: (data: QueryData<Row>) => void;
  let markStarted!: () => void;
  const started = new Promise<void>((resolve) => (markStarted = resolve));
  const read = () => {
    markStarted();
    return new Promise<QueryData<Row>>((resolve) => (answer = resolve));
  };
  return { read, started, answer: (data: QueryData<Row>) => answer(data) };
}

/** A mutation of the row that stays pending, as an edit in flight or queued offline, until the returned function settles it. */
function pendingMutation(operation: string, variables: object) {
  let answer = () => {};
  const answered = new Promise<void>((resolve) => (answer = resolve));
  const done = queryClient
    .getMutationCache()
    .build(queryClient, { mutationKey: ['attachment', operation], mutationFn: () => answered })
    .execute(variables);
  return () => {
    answer();
    return done;
  };
}

afterEach(() => {
  queryClient.clear();
  syncStore.getState().reset();
  rangeRows = [];
});

// A full read that changes overlapped overwrote them, and the cursor had moved past: a rename showed the old name and a deleted row came back.
describe('a canonical list read that changes overlapped', () => {
  /** Reads the home list from `startCursor` while the stream's range, a rename, a delete and a create, moves the cursor past them. */
  async function readOverlapping(startCursor: number, cached = list(row('a', 'old'), row('b', 'b'))) {
    queryClient.setQueryData(homeKey, cached);
    syncStore.getState().setOrgSeq(scope.organizationId, 'attachment', startCursor);
    const { read, started, answer } = heldRead();
    const result = queryClient.query({ ...syncedListOptions(queryOptions({ queryKey: homeKey, queryFn: read }), scope), staleTime: 0 });
    await started;

    rangeRows = [row('a', 'renamed', 2), row('b', 'b', 3, '2026-11-02T00:00:00.000Z'), row('c', 'created', 4)];
    syncStore.getState().setOrgSeq(scope.organizationId, 'attachment', 4);
    answer(list(row('a', 'old'), row('b', 'b')));
    return result;
  }

  it('merges the range announced while it ran', async () => {
    expect(names(await readOverlapping(1))).toEqual(['a:renamed', 'c:created']);
  });

  it('keeps a read that started before the first cursor as read, marked for a refetch', async () => {
    expect(names(await readOverlapping(0))).toEqual(['a:old', 'b:b']);
    expect(queryClient.getQueryState(homeKey)?.isInvalidated).toBe(true);
  });

  // The catchup's baseline reads no range: the mark alone brings back what changed before it.
  it('marks that read when the list holds a row with a pending edit', async () => {
    pendingMutation('update', { id: 'a', ops: { name: 'mine' } });
    expect(names(await readOverlapping(0, list(row('a', 'mine'), row('b', 'b'))))).toEqual(['a:mine', 'b:b']);
    expect(queryClient.getQueryState(homeKey)?.isInvalidated).toBe(true);
  });
});

// A refetch of a marked list replaced an optimistic row until its mutation settled: offline a queued edit showed the server value, a queued
// upload was missing and a queued delete was back.
describe('a list read that ends while rows have pending mutations', () => {
  it('keeps each such row as the cache holds it', async () => {
    queryClient.setQueryData(homeKey, list(row('edited', 'mine'), row('uploaded', 'queued upload'), row('other', 'cached')));
    pendingMutation('update', { id: 'edited', ops: { name: 'mine' } });
    pendingMutation('create', { data: [{ id: 'uploaded' }] });
    pendingMutation('delete', { rows: [{ id: 'deleted' }] });

    const read = async () => list(row('edited', 'server'), row('deleted', 'server'), row('other', 'server'));
    const result = await queryClient.query({ ...syncedListOptions(queryOptions({ queryKey: homeKey, queryFn: read })), staleTime: 0 });

    expect(names(result)).toEqual(['edited:mine', 'other:server', 'uploaded:queued upload']);
  });

  // A refetch that an own edit's settle overtook put the server's older row back, and an own echo moves no cursor to repair it.
  it('keeps the stored row of a mutation that settled while the read ran', async () => {
    queryClient.setQueryData(homeKey, list(row('edited', 'mine')));
    const settle = pendingMutation('update', { id: 'edited', ops: { name: 'mine' } });
    const { read, started, answer } = heldRead();
    const result = queryClient.query({ ...syncedListOptions(queryOptions({ queryKey: homeKey, queryFn: read })), staleTime: 0 });
    await started;

    await settle();
    queryClient.setQueryData(homeKey, list(row('edited', 'stored', 2)));
    answer(list(row('edited', 'server')));

    expect(names(await result)).toEqual(['edited:stored']);
  });

  // No write cancels a list read: a write that started and settled within one read was undone by it.
  it('keeps what an update, a create and a delete stored that started and settled while the read ran', async () => {
    queryClient.setQueryData(homeKey, list(row('edited', 'cached'), row('deleted', 'cached')));
    const { read, started, answer } = heldRead();
    const result = queryClient.query({ ...syncedListOptions(queryOptions({ queryKey: homeKey, queryFn: read })), staleTime: 0 });
    await started;

    const settled = [
      pendingMutation('update', { id: 'edited', ops: { name: 'mine' } }),
      pendingMutation('create', { data: [{ id: 'created' }] }),
      pendingMutation('delete', { rows: [{ id: 'deleted' }] }),
    ];
    await Promise.all(settled.map((settle) => settle()));
    queryClient.setQueryData(homeKey, list(row('created', 'stored', 3), row('edited', 'stored', 2)));
    answer(list(row('edited', 'server'), row('deleted', 'server')));

    expect(names(await result)).toEqual(['created:stored', 'edited:stored']);
  });
});

// A paged list read while rows of its first page had a pending delete: the emptied page ended the list, and a page that hid rows
// offset the next one short, so a row showed twice.
describe('a paged list read while rows of it have a pending delete', () => {
  it('hides them and pages by the token the server sent, before and after the delete settles', async () => {
    let server = ['a', 'b', 'c', 'd', 'e', 'f'].map((id) => row(id, id));
    // The server's token names the last row it sent, and the next page starts after it.
    const readPage = async (pageToken: string): Promise<QueryData<Row>> => {
      const start = pageToken ? server.findIndex(({ id }) => id === pageToken) + 1 : 0;
      const results = server.slice(start, start + 2);
      const more = start + 2 < server.length;
      return { results, totalSize: server.length, ...(more && { nextPageToken: results[results.length - 1].id }) };
    };
    const options = syncedListOptions(
      infiniteQueryOptions({ queryKey: keys.list.filtered({ q: 'x' }), ...tokenPaging(2, ({ pageToken = '' }) => readPage(pageToken)) }),
    );
    const table = new InfiniteQueryObserver(queryClient, options);
    const leave = table.subscribe(() => {});
    await vi.waitFor(() => expect(table.getCurrentResult().isSuccess).toBe(true));
    await table.fetchNextPage();
    const rows = () => table.getCurrentResult().data?.pages.flatMap(({ results }) => results.map(({ id }) => id));

    const settle = pendingMutation('delete', { rows: [{ id: 'a' }, { id: 'b' }] });
    cacheRemove(['attachment', 'list'], [{ id: 'a' }, { id: 'b' }]);
    await table.refetch();
    expect({ rows: rows(), hasNextPage: table.getCurrentResult().hasNextPage }).toEqual({ rows: ['c', 'd'], hasNextPage: true });

    server = server.slice(2);
    await settle();
    cacheRemove(['attachment', 'list'], [{ id: 'a' }, { id: 'b' }]);
    await table.fetchNextPage();
    expect({ rows: rows(), hasNextPage: table.getCurrentResult().hasNextPage }).toEqual({ rows: ['c', 'd', 'e', 'f'], hasNextPage: false });
    leave();
  });
});

let tokensIssued = 0;
/** The row a page token names; like a sealed token, each read issues a token of its own. */
const rowOfToken = (pageToken: string) => pageToken.split('#')[0];

/** Two of the server's rows after the row `pageToken` names, with a fresh token naming the last one while more follow. */
const pageOf = (server: string[], pageToken: string): QueryData<Row> => {
  const start = pageToken ? server.indexOf(rowOfToken(pageToken)) + 1 : 0;
  const results = server.slice(start, start + 2).map((id) => row(id, id));
  const more = start + 2 < server.length;
  return { results, totalSize: server.length, ...(more && { nextPageToken: `${results[results.length - 1].id}#${++tokensIssued}` }) };
};

/** A paged list of the key over `readPage`, read to its second page; `pages` lists each page as `id:name` rows and its total. */
async function twoPageList(queryKey: QueryKey, readPage: (pageToken: string) => Promise<QueryData<Row>>) {
  const table = new InfiniteQueryObserver(
    queryClient,
    syncedListOptions(infiniteQueryOptions({ queryKey, ...tokenPaging(2, ({ pageToken = '' }) => readPage(pageToken)) })),
  );
  const leave = table.subscribe(() => {});
  await vi.waitFor(() => expect(table.getCurrentResult().isSuccess).toBe(true));
  await table.fetchNextPage();
  const pages = () =>
    table
      .getCurrentResult()
      .data?.pages.map(({ results, totalSize }) => `${results.map(({ id, name }) => `${id}:${name}`).join(' ')} of ${totalSize}`);
  return { table, leave, pages };
}

// A page read in flight dropped the optimistic row of a create made meanwhile. Each optimistic write cancelled list reads to keep it.
describe('a paged list read that started before an optimistic create', () => {
  it('keeps the created row at the head of the first page, where the cache holds it', async () => {
    const server = ['a', 'b', 'c', 'd'];
    const { read, started, answer } = heldRead();
    let holding = false;
    const readPage = async (pageToken: string) => (holding && pageToken === '' ? read() : pageOf(server, pageToken));
    const { table, leave, pages } = await twoPageList(keys.list.filtered({ q: 'x' }), readPage);

    holding = true;
    const refetched = table.refetch();
    await started;
    pendingMutation('create', { data: [{ id: 'new' }] });
    cacheCreate(['attachment', 'list'], [row('new', 'mine')]);
    answer(pageOf(server, ''));
    await refetched;

    expect(pages()).toEqual(['new:mine a:a b:b of 5', 'c:c d:d of 4']);
    leave();
  });

  // Taken back on the page it left, the row would show twice once its new page is read.
  it('leaves a row of a pending update where the read puts it', async () => {
    let server = ['a', 'b', 'c', 'd'];
    const { table, leave, pages } = await twoPageList(keys.list.filtered({ q: 'x' }), async (pageToken) => pageOf(server, pageToken));

    pendingMutation('update', { id: 'a', ops: { name: 'mine' } });
    cacheUpdate(['attachment', 'list'], [row('a', 'mine')]);
    server = ['b', 'c', 'a', 'd'];
    await table.refetch();

    expect(pages()).toEqual(['b:b c:c of 4', 'a:mine d:d of 4']);
    leave();
  });
});

// The paged list consumed the query's abort signal, so the last observer leaving mid-refetch cancelled it with revert: the read was
// discarded and the list kept the unmarked state of its last patch.
describe('a paged list whose last observer leaves while it reads', () => {
  it('caches its read', async () => {
    const { read, started, answer } = heldRead();
    const options = syncedListOptions(infiniteQueryOptions({ queryKey: keys.list.filtered({ q: 'x' }), ...tokenPaging(2, () => read()) }));
    const leave = new InfiniteQueryObserver(queryClient, options).subscribe(() => {});
    await started;

    leave();
    answer(list(row('a', 'fresh')));

    await vi.waitFor(() => expect(queryClient.getQueryData(options.queryKey)?.pages[0].results).toEqual([row('a', 'fresh')]));
  });
});

describe('a marked list under an app whose global refetchOnMount is false', () => {
  it('refetches when a reader mounts', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { refetchOnMount: false, staleTime: Number.POSITIVE_INFINITY } } });
    let reads = 0;
    const options = syncedListOptions(
      queryOptions({
        queryKey: homeKey,
        queryFn: async () => {
          reads++;
          return list(row('a', 'fresh'));
        },
      }),
      scope,
    );
    client.setQueryData(homeKey, list(row('a', 'stale')));
    client.getQueryCache().find({ queryKey: homeKey, exact: true })?.invalidate();

    const unsubscribe = new QueryObserver(client, options).subscribe(() => {});
    await vi.waitFor(() => expect(reads).toBe(1));
    await vi.waitFor(() => expect(names(client.getQueryData(homeKey))).toEqual(['a:fresh']));
    unsubscribe();
  });
});
