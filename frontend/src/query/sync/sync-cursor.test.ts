// review:unreviewed

import '~/query/tests/query-client-env';
import { QueryObserver } from '@tanstack/react-query';
import { hierarchy } from 'shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('~/query/on-error', () => ({ onError: vi.fn() }));
vi.mock('~/query/lists/route-organization', () => ({ getRouteOrganizationId: () => 'org-1' }));

const { createEntityKeys } = await import('~/query/lists/create-query-keys');
const { registerEntityQueryKeys } = await import('~/query/lists/entity-query-registry');
const { syncedListOptions } = await import('~/query/lists/synced-list-options');
const { queryClient } = await import('~/query/query-client');
const { fetchRange } = await import('~/query/sync/sync-cache');
const { applyRange, dropRows, invalidateLane, rangeOf, startOver } = await import('~/query/sync/sync-cursor');
const { keepOrgs, cursorOf, resetSyncCheckpoint, setCursor, syncStore } = await import('~/query/sync/sync-store');

const lane = { organizationId: 'org-1', productType: 'attachment' as const };
const keys = createEntityKeys<Record<string, never>>('attachment');
const homeKey = keys.list.home('org-1');
const orgHome = hierarchy.resolveAncestorIdsAt('attachment', 'organization', { id: 'org-1' });
const row = (id: string, name: string, seq: number, deletedAt: string | null = null) => ({
  ...orgHome,
  id,
  name,
  seq,
  deletedAt,
  organizationId: 'org-1',
});
type Row = ReturnType<typeof row>;
const list = (...results: Row[]) => ({ results, totalSize: results.length });
const isInvalidated = (key: readonly unknown[] = homeKey) => queryClient.getQueryState(key)?.isInvalidated;
const names = () =>
  queryClient
    .getQueryData<{ results: Row[] }>(homeKey)
    ?.results.map(({ id, name }) => `${id}:${name}`)
    .sort();
const rangeTo = (untilSeq: number, afterSeq = 1) => rangeOf('org-1', 'attachment', { afterSeq, untilSeq });

/** Reads the home list, which returns `page` after `meanwhile` ran. */
async function readDuring(meanwhile: () => void, page = list(row('a', 'old', 1), row('b', 'b', 1))) {
  await queryClient.query({
    ...syncedListOptions({
      queryKey: homeKey,
      queryFn: async () => {
        meanwhile();
        return page;
      },
    }),
    staleTime: 0,
  });
}

beforeEach(() => {
  registerEntityQueryKeys(keys);
  keepOrgs(new Set(['org-1']));
  syncStore.setState({ generation: 1 });
  setCursor(lane, 1);
});

afterEach(() => {
  vi.useRealTimers();
  queryClient.clear();
  resetSyncCheckpoint();
});

// Each case hid a change for good: the list stayed fresh, and no later catchup lists what the cursor passed.
describe('a change is in every cached query, or the query is invalidated', () => {
  it('writes the rows of a range again into a list that was being read', async () => {
    const changes = [row('a', 'renamed', 2), row('b', 'b', 3, '2026-11-02T00:00:00.000Z'), row('c', 'created', 4)];
    await readDuring(() => void applyRange(rangeTo(4), changes, 'active'));

    expect(names()).toEqual(['a:renamed', 'c:created']);
    expect(isInvalidated()).toBe(false);
    expect(cursorOf(lane)).toBe(4);
  });

  it('invalidates a list that was being read while the cursor passed changes nobody read', async () => {
    await readDuring(() => invalidateLane(lane, 'none', 9));
    expect(isInvalidated()).toBe(true);
  });

  it('drops a range of the old sync counters that returns after they were rebuilt', () => {
    const range = rangeTo(24, 20);
    queryClient.setQueryData(homeKey, list(row('a', 'old', 1)));
    startOver([{ ...lane, frontier: 16 }]);
    syncStore.setState({ generation: 2 });

    expect(applyRange(range, [row('a', 'of the old sync counters', 21)], 'active')).toBeNull();
    expect(cursorOf(lane)).toBe(16);
    expect(names()).toEqual(['a:old']);
  });

  it.each([
    ['moved out of reach', () => dropRows(lane, ['a'])],
    ['was deleted without a tombstone', () => invalidateLane(lane, 'none')],
  ])('must not write a row back that %s while a range listing it was fetched', async (_case, meanwhile) => {
    registerEntityQueryKeys(keys, async () => {
      meanwhile();
      return { results: [row('a', 'renamed', 2), row('b', 'b', 3)], totalSize: 2 };
    });
    queryClient.setQueryData(homeKey, list(row('b', 'b', 1)));

    const range = rangeTo(3);
    applyRange(range, await fetchRange(range), 'none');

    expect(names()).toEqual(['b:b']);
    expect(cursorOf(lane)).toBe(3);
  });

  it('gives an organization that left no cursor back', () => {
    const range = rangeTo(4);
    keepOrgs(new Set());

    expect(applyRange(range, [], 'active')).toBeNull();
    expect(cursorOf(lane)).toBeUndefined();
  });

  it('gives a lane without a start none by a live range: only a catchup knows what came before', () => {
    keepOrgs(new Set());
    keepOrgs(new Set(['org-1']));

    applyRange(rangeTo(9, 8), [], 'active');
    expect(cursorOf(lane)).toBeUndefined();
  });

  it('invalidates a cached detail with the lists when a range could not be fetched', () => {
    queryClient.setQueryData(keys.detail.byId('a'), row('a', 'old', 1));
    applyRange(rangeTo(4), null, 'active');

    expect(isInvalidated(keys.detail.byId('a'))).toBe(true);
    expect(cursorOf(lane)).toBe(4);
  });

  it('keeps a detail invalidated that closed while it was read: the cancel restores the state from before the read', async () => {
    const detailKey = keys.detail.byId('a');
    queryClient.setQueryData(detailKey, row('a', 'old', 1));
    const close = new QueryObserver(queryClient, {
      queryKey: detailKey,
      queryFn: ({ signal }) => new Promise<Row>((_, reject) => signal.addEventListener('abort', () => reject(new Error('aborted')))),
      staleTime: 0,
    }).subscribe(() => {});
    expect(queryClient.getQueryState(detailKey)?.fetchStatus).toBe('fetching');

    applyRange(rangeTo(4), null, 'none');
    close();

    expect(queryClient.getQueryState(detailKey)?.fetchStatus).toBe('idle');
    expect(isInvalidated(detailKey)).toBe(true);
    expect(cursorOf(lane)).toBe(4);
  });

  it('reads an open list again whose read began before it was invalidated', async () => {
    const reads: Row[][] = [[row('a', 'old', 1)], [row('a', 'renamed', 2)]];
    const read = vi.fn(async () => {
      if (reads.length === 2) invalidateLane(lane, 'none', 2);
      return list(...(reads.shift() ?? []));
    });
    const stop = new QueryObserver(queryClient, { queryKey: homeKey, queryFn: read }).subscribe(() => {});
    await vi.waitFor(() => expect(names()).toEqual(['a:renamed']));
    stop();
  });
});
