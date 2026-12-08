import type { QueryKey } from '@tanstack/react-query';
import type { StreamSignal } from 'sdk';
import type { ChannelEntityType, ProductEntityType } from 'shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { stubLocalStorage } from '~/query/tests/query-client-env';

// An app's shape: tasks below a project, steps below a section inside it, notes at the organization.
vi.mock('shared', async (importOriginal) => {
  const actual = await importOriginal<typeof import('shared')>();
  const roles = actual.createRoleRegistry(['member'] as const);
  const hierarchy = actual
    .createEntityHierarchy(roles)
    .user()
    .organization({ roles: roles.all })
    .channel('project', { parent: 'organization', roles: roles.all })
    .channel('section', { parent: 'project', roles: roles.all })
    .product('task', { parent: 'project' })
    .product('step', { parent: 'section' })
    .product('note', { parent: 'organization' })
    .build();
  return {
    ...actual,
    appConfig: {
      slug: 'test',
      channelEntityTypes: hierarchy.channelTypes,
      entityIdColumnKeys: hierarchy.idColumnKeys,
      seenTrackedProductTypes: ['task'],
      productEmbeddings: [],
    },
    hierarchy,
    isChannel: hierarchy.isChannel,
    isProduct: hierarchy.isProduct,
    isSeenTracked: (type: string) => type === 'task',
  };
});

const invalidateMemberships = vi.fn();
const invalidateMemberQueries = vi.fn();
vi.mock('~/modules/me/memberships-cache', async (importOriginal) => ({
  ...(await importOriginal<typeof import('~/modules/me/memberships-cache')>()),
  invalidateMemberships: () => invalidateMemberships(),
}));
vi.mock('~/modules/memberships/member-refresh', () => ({
  invalidateMemberQueries: (organizationId: string) => invalidateMemberQueries(organizationId),
}));
// The deleted project is not on screen: the marks wait for the lists to be opened.
vi.mock('~/query/sync/on-screen', () => ({ isPathOnScreen: () => false }));
vi.mock('~/query/writes/stx', async (importOriginal) => ({
  ...(await importOriginal<typeof import('~/query/writes/stx')>()),
  sourceId: 'test-source',
}));
vi.mock('~/routes/-router-instance', () => ({ getRouter: () => ({ subscribe: vi.fn(), state: { matches: [] } }) }));

stubLocalStorage();

const { meKeys } = await import('~/modules/me/query');
const { createEntityKeys } = await import('~/query/lists/create-query-keys');
const { registerEntityQueryKeys } = await import('~/query/lists/entity-query-registry');
const { queryClient } = await import('~/query/query-client');
const { onRowsMissed, onRowsRemoved } = await import('~/query/sync/sync-events');
const { handleChannelDeleted } = await import('~/query/sync/channel-deleted');
const { syncStore } = await import('~/query/sync/sync-store');

// The synthetic types exist only in this file's shared mock, hence the casts.
const taskType = 'task' as ProductEntityType;
const noteType = 'note' as ProductEntityType;
const stepType = 'step' as ProductEntityType;
const projectType = 'project' as ChannelEntityType;
const sectionType = 'section' as ChannelEntityType;
const taskKeys = createEntityKeys<Record<string, never>>(taskType);
const noteKeys = createEntityKeys<Record<string, never>>(noteType);
const stepKeys = createEntityKeys<Record<string, never>>(stepType);
const projectKeys = createEntityKeys<Record<string, never>>(projectType);
const sectionKeys = createEntityKeys<Record<string, never>>(sectionType);
registerEntityQueryKeys(taskKeys);
registerEntityQueryKeys(noteKeys);
registerEntityQueryKeys(stepKeys);
registerEntityQueryKeys(projectKeys);
registerEntityQueryKeys(sectionKeys);

const task = (id: string, projectId: string) => ({ id, organizationId: 'org-1', projectId });
const section = (id: string, projectId: string) => ({ id, organizationId: 'org-1', projectId });
const step = (id: string, sectionId: string, projectId: string) => ({ id, organizationId: 'org-1', projectId, sectionId });
const list = <T>(items: T[]) => ({ results: items, totalSize: items.length });

const homeOfP1: QueryKey = taskKeys.list.home('org-1', 'p1');
const homeOfP2: QueryKey = taskKeys.list.home('org-1', 'p2');
const acrossProjects: QueryKey = [...taskKeys.list.org('org-1'), { q: '' }];
const notes: QueryKey = noteKeys.list.home('org-1');
const sections: QueryKey = sectionKeys.list.org('org-1');
const steps: QueryKey = stepKeys.list.org('org-1');

/** What an org admin outside project p1 holds: p1's tasks in its home list, an org-wide list and a detail, and p2 beside it. */
function seedCache() {
  queryClient.setQueryData(homeOfP1, list([task('t1', 'p1'), task('t2', 'p1')]));
  queryClient.setQueryData(homeOfP2, list([task('t3', 'p2')]));
  queryClient.setQueryData(acrossProjects, list([task('t1', 'p1'), task('t3', 'p2')]));
  queryClient.setQueryData(taskKeys.detail.byId('t1'), task('t1', 'p1'));
  queryClient.setQueryData(notes, list([{ id: 'n1', organizationId: 'org-1' }]));
  queryClient.setQueryData(projectKeys.list.org('org-1'), list([{ id: 'p1' }, { id: 'p2' }]));
  queryClient.setQueryData(projectKeys.detail.byId('p1'), { id: 'p1' });
  queryClient.setQueryData(sections, list([section('s1', 'p1'), section('s2', 'p2')]));
  queryClient.setQueryData(sectionKeys.detail.byId('s1'), section('s1', 'p1'));
  queryClient.setQueryData(steps, list([step('st1', 's1', 'p1'), step('st2', 's2', 'p2')]));
  queryClient.setQueryData(meKeys.memberships, { results: [{ organizationId: 'org-1', channelId: 'p1' }] });
}

const signal = (overrides: Partial<StreamSignal> = {}): StreamSignal => ({
  type: 'channel.deleted',
  organizationId: 'org-1',
  subjectId: 'p1',
  ...overrides,
});

const idsOf = (key: QueryKey) => queryClient.getQueryData<{ results: { id: string }[] }>(key)?.results.map(({ id }) => id);
const isMarked = (key: QueryKey) => queryClient.getQueryState(key)?.isInvalidated;

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.runOnlyPendingTimers();
  vi.useRealTimers();
  queryClient.clear();
  vi.clearAllMocks();
  syncStore.getState().reset();
});

describe('channel.deleted', () => {
  it('drops the cached rows a deleted project took by cascade, the project itself, and marks the lists of what lived below it', () => {
    seedCache();
    const removed: string[] = [];
    const missed: string[] = [];
    const stop = onRowsRemoved(({ channelId, ids }) => removed.push(...ids.map((id) => `${channelId}:${id}`)));
    const stopMissed = onRowsMissed(({ productTypes }) => missed.push(...productTypes));

    handleChannelDeleted(signal());
    stop();
    stopMissed();

    // The cascade sent no change for these rows: without the signal they stay in every list and detail.
    expect(idsOf(homeOfP1)).toEqual([]);
    expect(idsOf(acrossProjects)).toEqual(['t3']);
    expect(queryClient.getQueryData<{ totalSize: number }>(acrossProjects)?.totalSize).toBe(1);
    expect(queryClient.getQueryData(taskKeys.detail.byId('t1'))).toBeUndefined();
    expect(idsOf(homeOfP2)).toEqual(['t3']);
    expect(removed.toSorted()).toEqual(['p1:t1', 'p1:t2', 's1:st1']);

    // Rows below it that were never cached still count in the server's lists: each one refetches when opened.
    for (const key of [homeOfP1, homeOfP2, acrossProjects]) expect(isMarked(key)).toBe(true);
    expect(isMarked(notes)).toBe(false);
    // What counts synced rows recounts: rows never cached left with the channel too.
    expect(missed.length).toBeGreaterThan(0);

    expect(idsOf(projectKeys.list.org('org-1'))).toEqual(['p2']);
    expect(queryClient.getQueryData(projectKeys.detail.byId('p1'))).toBeUndefined();
    expect(invalidateMemberships).toHaveBeenCalled();
  });

  it('drops the channels inside the deleted one and their rows in one pass: a cascade sends one signal, for its root', () => {
    seedCache();

    handleChannelDeleted(signal());

    expect(idsOf(sections)).toEqual(['s2']);
    expect(queryClient.getQueryData(sectionKeys.detail.byId('s1'))).toBeUndefined();
    expect(idsOf(steps)).toEqual(['st2']);
    expect(invalidateMemberQueries.mock.calls).toEqual([['org-1']]);
  });

  it('missed while away, it names no channel: the lists of every type below a channel take the mark, and no row is dropped', () => {
    seedCache();

    handleChannelDeleted(signal({ subjectId: null }));

    expect(idsOf(homeOfP1)).toEqual(['t1', 't2']);
    for (const key of [homeOfP1, homeOfP2, acrossProjects]) expect(isMarked(key)).toBe(true);
    expect(isMarked(notes)).toBe(false);
    expect(invalidateMemberships).not.toHaveBeenCalled();
  });

  it('missed while away, must not refetch a list when a start-over refetch is due', () => {
    seedCache();
    // A new generation: every client runs its versioned signals once, and refetches its synced cache at its share of the spread.
    syncStore.getState().adoptGeneration(1, 0);
    syncStore.getState().adoptGeneration(2, 10_000);

    handleChannelDeleted(signal({ subjectId: null }));

    for (const key of [homeOfP1, homeOfP2, acrossProjects]) expect(isMarked(key)).toBe(false);
    expect(invalidateMemberQueries).toHaveBeenCalledWith('org-1');
  });
});
