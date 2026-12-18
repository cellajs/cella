// review:unreviewed

import '~/query/tests/query-client-env';
import { QueryObserver } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('~/query/on-error', () => ({ onError: vi.fn() }));
vi.mock('~/query/lists/org-tenant-ids', () => ({ getTenantIdForOrg: () => 'tenant-1', getRouteOrganizationId: () => 'org-1' }));

const { createEntityKeys } = await import('~/query/lists/create-query-keys');
const { registerEntityQueryKeys } = await import('~/query/lists/entity-query-registry');
const { syncedListOptions } = await import('~/query/lists/synced-list-options');
const { queryClient } = await import('~/query/query-client');
const { applyRange, invalidateLane, rangeOf, startOver } = await import('~/query/sync/sync-cursor');
const { keepOrgs, cursorOf, resetSyncCheckpoint, setCursor, syncStore } = await import('~/query/sync/sync-store');

const lane = { organizationId: 'org-1', productType: 'attachment' as const };
const home = { organizationId: 'org-1', tenantId: 'tenant-1' };
const keys = createEntityKeys<Record<string, never>>('attachment');
const homeKey = keys.list.home('org-1');
const row = (id: string, name: string, seq: number, deletedAt: string | null = null) => ({ id, name, seq, deletedAt, organizationId: 'org-1' });
type Row = ReturnType<typeof row>;
const list = (...results: Row[]) => ({ results, totalSize: results.length });
const isInvalidated = (key: readonly unknown[] = homeKey) => queryClient.getQueryState(key)?.isInvalidated;
const names = () =>
  queryClient
    .getQueryData<{ results: Row[] }>(homeKey)
    ?.results.map(({ id, name }) => `${id}:${name}`)
    .sort();
const rangeTo = (untilSeq: number, afterSeq = 1) => rangeOf('org-1', 'attachment', { afterSeq, untilSeq });

/** Reads the home list, which answers `answer` after `meanwhile` ran. */
async function readDuring(meanwhile: () => void, answer = list(row('a', 'old', 1), row('b', 'b', 1))) {
  await queryClient.query({
    ...syncedListOptions(
      {
        queryKey: homeKey,
        queryFn: async () => {
          meanwhile();
          return answer;
        },
      },
      home,
    ),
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

// Each case hid a change for good: the list stayed fresh, and no later catchup names what the cursor passed.
describe('a change is in every cached query, or the query is invalidated', () => {
  it('writes the rows of a range again into a list that was being read', async () => {
    const changes = [row('a', 'renamed', 2), row('b', 'b', 3, '2026-11-02T00:00:00.000Z'), row('c', 'created', 4)];
    await readDuring(() => void applyRange(rangeTo(4), { rows: changes, complete: true }, 'active'));

    expect(names()).toEqual(['a:renamed', 'c:created']);
    expect(isInvalidated()).toBe(false);
    expect(cursorOf(lane)).toBe(4);
  });

  it('invalidates a list that was being read while the cursor passed changes nobody read', async () => {
    await readDuring(() => invalidateLane(lane, 'none', 9));
    expect(isInvalidated()).toBe(true);
  });

  it('drops a range of the old books that answers after they were rebuilt', () => {
    const range = rangeTo(24, 20);
    queryClient.setQueryData(homeKey, list(row('a', 'old', 1)));
    startOver(0);
    syncStore.setState({ generation: 2 });
    setCursor(lane, 16);

    expect(applyRange(range, { rows: [row('a', 'of the old books', 21)], complete: true }, 'active')).toBeNull();
    expect(cursorOf(lane)).toBe(16);
    expect(names()).toEqual(['a:old']);
  });

  it('gives an organization that left no cursor back', () => {
    const range = rangeTo(4);
    keepOrgs(new Set());

    expect(applyRange(range, { rows: [], complete: true }, 'active')).toBeNull();
    expect(cursorOf(lane)).toBeUndefined();
  });

  it('gives a lane without a start none by a live range: only a catchup knows what came before', () => {
    keepOrgs(new Set());
    keepOrgs(new Set(['org-1']));

    applyRange(rangeTo(9, 8), { rows: [], complete: true }, 'active');
    expect(cursorOf(lane)).toBeUndefined();
  });

  it('invalidates a cached detail with the lists when a range came back short', () => {
    queryClient.setQueryData(keys.detail.byId('a'), row('a', 'old', 1));
    applyRange(rangeTo(4), { rows: [], complete: false }, 'active');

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

    applyRange(rangeTo(4), { rows: [], complete: false }, 'none');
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
