// review:unreviewed

import { QueryClient, QueryObserver } from '@tanstack/react-query';
import { describe, expect, it, vi } from 'vitest';
import { cancelKeepingInvalidated, removeDetailQueriesOnceUnobserved, writeListChanges } from '~/query/lists/cache-mutations';
import { queryClient } from '~/query/query-client';

vi.mock('~/query/query-client', () => ({ queryClient: new QueryClient() }));

// A patch, or the cancel of a refetch it overlapped, made the list fresh: overflow and generation refetches were lost.
describe('an invalidated list stays invalidated', () => {
  const key = ['task', 'list', 'org-1', 'org-1'];
  const invalidatedList = async () => {
    queryClient.setQueryData(key, { results: [{ id: 'a', name: 'a' }], totalSize: 1 }, { updatedAt: 1000 });
    await queryClient.invalidateQueries({ queryKey: key, refetchType: 'none' });
  };

  it('through a patch of a row the list does not hold, which writes nothing', async () => {
    await invalidatedList();
    writeListChanges(key, { remove: [], update: [{ id: 'b' }], create: [] });
    expect(queryClient.getQueryState(key)).toMatchObject({ isInvalidated: true, dataUpdatedAt: 1000 });
  });

  it('through a patch of a row it holds', async () => {
    await invalidatedList();
    const renamed = { id: 'a', name: 'renamed' };
    writeListChanges(key, { remove: [], update: [renamed], create: [] });
    expect(queryClient.getQueryState(key)).toMatchObject({ isInvalidated: true, data: { results: [renamed] } });
  });

  it('through a patch while it refetches, and an edit that cancels the refetch', async () => {
    await invalidatedList();
    const refetch = queryClient.query({ queryKey: key, queryFn: () => new Promise(() => {}) });
    const renamed = { id: 'a', name: 'renamed' };
    writeListChanges(key, { remove: [], update: [renamed], create: [] });
    await cancelKeepingInvalidated(['task', 'list', 'org-1']);
    await refetch;
    expect(queryClient.getQueryState(key)).toMatchObject({ isInvalidated: true, fetchStatus: 'idle' });
  });
});

// An edit cancelled a list's first read and nothing read it again: the table showed no rows until it remounted.
describe('an optimistic write during a first read', () => {
  it('lets the read finish', async () => {
    // An organization of its own: the tests above leave data under org-1's list, which would make this read warm.
    const key = ['task', 'list', 'org-2', 'org-2'];
    let resolveRead: ((data: unknown) => void) | undefined;
    const read = queryClient.query({ queryKey: key, queryFn: () => new Promise((resolve) => (resolveRead = resolve)) });
    await vi.waitFor(() => expect(resolveRead).toBeDefined());

    await cancelKeepingInvalidated(['task', 'list', 'org-2']);
    resolveRead?.({ results: [{ id: 'a' }], totalSize: 1 });
    await read.catch(() => {});
    expect(queryClient.getQueryState(key)).toMatchObject({ status: 'success', data: { results: [{ id: 'a' }] } });
  });
});

describe('removeDetailQueriesOnceUnobserved', () => {
  it('leaves a detail a page still shows until the page lets go of it, so the deleted row is not fetched again', () => {
    const key = ['organization', 'detail', 'org-1'];
    const fetchDetail = vi.fn(async () => 'fetched again');
    queryClient.setQueryData(key, 'detail');
    // The settings page of the just deleted organization, still mounted while the delete settles.
    const leavePage = new QueryObserver(queryClient, { queryKey: key, queryFn: fetchDetail, staleTime: Number.POSITIVE_INFINITY }).subscribe(
      () => {},
    );

    removeDetailQueriesOnceUnobserved(['organization', 'detail'], ['org-1']);
    expect(queryClient.getQueryData(key)).toBe('detail');

    leavePage();
    expect(queryClient.getQueryData(key)).toBeUndefined();
    expect(fetchDetail).not.toHaveBeenCalled();
  });
});
