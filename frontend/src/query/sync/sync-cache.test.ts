// review:unreviewed

import '~/query/tests/query-client-env';
import type { ProductEntityType } from 'shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SeqRange } from '~/query/lists/entity-query-registry';

// 'task' is homed at a `project` channel to exercise home-list placement; the template only has org-homed attachments.
vi.mock('shared', async (importOriginal) => {
  const actual = await importOriginal<typeof import('shared')>();
  const roles = actual.createRoleRegistry(['member', 'participant'] as const);
  const hierarchy = actual
    .createEntityHierarchy(roles)
    .user()
    .organization({ roles: roles.all })
    .channel('project', { parent: 'organization', roles: [roles.member] })
    .product('task', { parent: 'project' })
    .product('comment', { parent: 'organization' })
    .build();
  return {
    ...actual,
    appConfig: {
      channelEntityTypes: hierarchy.channelTypes,
      entityIdColumnKeys: hierarchy.idColumnKeys,
    },
    hierarchy,
    isChannel: hierarchy.isChannel,
    isProduct: hierarchy.isProduct,
  };
});

const { ApiError } = await import('~/lib/api');
const { createEntityKeys } = await import('~/query/lists/create-query-keys');
const { registerEntityQueryKeys, registerEqualityFilterKeys, rangeChunkSize } = await import('~/query/lists/entity-query-registry');
const { queryClient } = await import('~/query/query-client');
const { fetchRange, removeEntityDetailsBelow, writeServerRows } = await import('~/query/sync/sync-cache');

// The synthetic 'task' and 'comment' types exist only in this file's shared mock, hence the casts.
const taskType = 'task' as ProductEntityType;
const comment = 'comment' as ProductEntityType;

/** Reads a range and writes its rows, as a flush does. */
async function readRange(productType: ProductEntityType, organizationId: string, range: SeqRange) {
  const result = await fetchRange({ organizationId, productType, ...range });
  writeServerRows(productType, result.rows, organizationId);
  return result;
}

describe('realtime cache ops', () => {
  afterEach(() => {
    queryClient.clear();
    vi.restoreAllMocks();
  });

  it('removes tombstone rows returned by seq range fetch', async () => {
    const keys = createEntityKeys<Record<string, never>>('attachment');
    registerEntityQueryKeys(keys, async () => ({
      results: [{ id: 'attachment-1', organizationId: 'org-1', deletedAt: '2026-06-16T20:00:00.000Z' }],
      totalSize: 1,
    }));

    queryClient.setQueryData(keys.detail.byId('attachment-1'), { id: 'attachment-1', organizationId: 'org-1' });
    queryClient.setQueryData(keys.list.home('org-1'), {
      results: [{ id: 'attachment-1', organizationId: 'org-1' }],
      totalSize: 1,
    });

    const { status } = await readRange('attachment', 'org-1', { afterSeq: 3, untilSeq: 4 });

    expect(status).toBe('ok');
    expect(queryClient.getQueryData(keys.detail.byId('attachment-1'))).toBeUndefined();
    expect(queryClient.getQueryData(keys.list.home('org-1'))).toEqual({ results: [], totalSize: 0 });
  });

  it('a new row lands only in the list of its home channel: its deepest non-null ancestor, else the organization', async () => {
    const keys = createEntityKeys<Record<string, never>>(taskType);
    registerEntityQueryKeys(keys, async () => ({
      results: [
        { id: 'task-1', organizationId: 'org-1', projectId: 'project-1', name: 'project level' },
        { id: 'task-2', organizationId: 'org-1', projectId: null, name: 'org level' },
      ],
      totalSize: 2,
    }));

    queryClient.setQueryData(keys.list.home('org-1', 'project-1'), { results: [], totalSize: 0 });
    queryClient.setQueryData(keys.list.home('org-1', 'project-2'), { results: [], totalSize: 0 });
    queryClient.setQueryData(keys.list.home('org-1'), { results: [], totalSize: 0 });

    const { status } = await readRange(taskType, 'org-1', { afterSeq: 2, untilSeq: 4 });

    expect(status).toBe('ok');
    const ids = (key: readonly unknown[]) => queryClient.getQueryData<{ results: { id: string }[] }>(key)?.results.map((item) => item.id);
    expect(ids(keys.list.home('org-1', 'project-1'))).toEqual(['task-1']);
    expect(ids(keys.list.home('org-1'))).toEqual(['task-2']);
    expect(ids(keys.list.home('org-1', 'project-2'))).toEqual([]);
  });

  it('applies each row of one range by its own rule: a rename in place, a tombstone out, a move to its new home, new rows in turn', async () => {
    const keys = createEntityKeys<Record<string, never>>(taskType);
    const task = (id: string, seq: number, extra: Record<string, unknown> = {}) => ({
      id,
      organizationId: 'org-1',
      projectId: 'project-1',
      seq,
      ...extra,
    });
    registerEntityQueryKeys(keys, async () => ({
      results: [
        task('task-1', 5, { name: 'renamed' }),
        task('task-2', 6, { deletedAt: '2026-06-16T20:00:00.000Z' }),
        task('task-3', 7, { projectId: 'project-2' }),
        task('task-4', 8),
        task('task-5', 9),
      ],
      totalSize: 5,
    }));
    queryClient.setQueryData(keys.list.home('org-1', 'project-1'), {
      results: [task('task-1', 1), task('task-2', 2), task('task-3', 3)],
      totalSize: 3,
    });
    queryClient.setQueryData(keys.list.home('org-1', 'project-2'), { results: [], totalSize: 0 });

    await readRange(taskType, 'org-1', { afterSeq: 4, untilSeq: 9 });

    const list = (projectId: string) =>
      queryClient.getQueryData<{ results: { id: string; name?: string }[]; totalSize: number }>(keys.list.home('org-1', projectId));
    expect(list('project-1')?.results.map(({ id }) => id)).toEqual(['task-5', 'task-4', 'task-1']);
    expect(list('project-1')?.results[2]?.name).toBe('renamed');
    expect(list('project-1')?.totalSize).toBe(3);
    expect(list('project-2')).toMatchObject({ results: [{ id: 'task-3' }], totalSize: 1 });
  });

  it('updates a cached row in place without invalidating filtered lists', async () => {
    const keys = createEntityKeys<Record<string, never>>('attachment');
    registerEntityQueryKeys(keys, async () => ({
      results: [{ id: 'attachment-1', organizationId: 'org-1', name: 'renamed' }],
      totalSize: 1,
    }));

    const filteredKey = [...keys.list.org('org-1'), { q: '', orderBy: 'createdAt desc' }];
    queryClient.setQueryData(filteredKey, {
      results: [{ id: 'attachment-1', organizationId: 'org-1', name: 'old' }],
      totalSize: 1,
    });

    await readRange('attachment', 'org-1', { afterSeq: 7, untilSeq: 8 });

    const filtered = queryClient.getQueryData<{ results: { id: string; name: string }[]; totalSize: number }>(filteredKey);
    expect(filtered?.results[0]?.name).toBe('renamed');
    expect(filtered?.totalSize).toBe(1);
    expect(queryClient.getQueryState(filteredKey)?.isInvalidated).toBe(false);
  });

  // The range was read before the write committed and its response arrives after the write's.
  it.each([
    ['in flight when the fetch starts', true],
    ['sent while the fetch runs', false],
  ])('keeps the copy that an own write %s stored, over the older copy in the range', async (_case, sentFirst) => {
    const keys = createEntityKeys<Record<string, never>>('attachment');
    let respond = (_page: { results: { id: string }[]; totalSize: number }) => {};
    registerEntityQueryKeys(keys, () => new Promise((resolve) => (respond = resolve)));
    const stored = (name: string) => ({ results: [{ id: 'attachment-1', organizationId: 'org-1', name }], totalSize: 1 });
    queryClient.setQueryData(keys.list.home('org-1'), stored('first edit'));

    const send = () =>
      queryClient.getMutationCache().build(
        queryClient,
        { mutationKey: keys.update },
        {
          context: undefined,
          data: undefined,
          error: null,
          failureCount: 0,
          failureReason: null,
          isPaused: false,
          status: 'pending',
          variables: { id: 'attachment-1', ops: { name: 'second edit' } },
          submittedAt: Date.now(),
        },
      );
    const sent = sentFirst ? send() : undefined;
    const read = readRange('attachment', 'org-1', { afterSeq: 3, untilSeq: 4 });
    const write = sent ?? send();
    queryClient.setQueryData(keys.list.home('org-1'), stored('second edit'));
    write.state = { ...write.state, status: 'success' };
    respond(stored('first edit'));

    expect((await read).status).toBe('ok');
    expect(queryClient.getQueryData(keys.list.home('org-1'))).toEqual(stored('second edit'));
  });

  // The caller invalidates and keeps its cursor: a cut-short or ignored range would move it past rows never received.
  const renamed = (id: string, seq: number) => ({ id, organizationId: 'org-1', name: 'renamed', seq });
  it.each([
    [
      'overflow',
      'a full chunk, which may stop short of the range',
      { afterSeq: 0, untilSeq: 1500 },
      async () => ({
        results: Array.from({ length: rangeChunkSize }, (_, i) => renamed(`attachment-${i + 1}`, i + 1)),
        totalSize: 1500,
      }),
    ],
    ['unsupported', 'a row at afterSeq', { afterSeq: 4, untilSeq: 7 }, async () => ({ results: [renamed('attachment-1', 4)], totalSize: 1 })],
    ['unsupported', 'a row past untilSeq', { afterSeq: 4, untilSeq: 7 }, async () => ({ results: [renamed('attachment-1', 8)], totalSize: 1 })],
    [
      'error',
      'a rejected fetch',
      { afterSeq: 4, untilSeq: 7 },
      async () => {
        throw new Error('network down');
      },
    ],
    [
      'rejected',
      'a rejection, which no second try changes',
      { afterSeq: 4, untilSeq: 7 },
      async () => {
        throw new ApiError({ status: 403, type: 'forbidden' });
      },
    ],
  ] as const)('reports %s for %s and leaves the caches as they were', async (status, _case, range, rangeFetch) => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const keys = createEntityKeys<Record<string, never>>('attachment');
    registerEntityQueryKeys(keys, rangeFetch);
    const cached = { results: [{ id: 'attachment-1', organizationId: 'org-1', name: 'old' }], totalSize: 1 };
    queryClient.setQueryData(keys.list.home('org-1'), cached);

    const result = await readRange('attachment', 'org-1', range);

    expect(result.status).toBe(status);
    expect(queryClient.getQueryData(keys.list.home('org-1'))).toEqual(cached);
    expect(queryClient.getQueryData(keys.detail.byId('attachment-1'))).toBeUndefined();
  });
});

describe('details of rows a frame removes without listing them', () => {
  afterEach(() => queryClient.clear());

  it('must not keep a cached detail of the type below the channel, and leaves those of another channel', () => {
    const keys = createEntityKeys<Record<string, never>>(taskType);
    registerEntityQueryKeys(keys);
    const task = (id: string, projectId: string) => ({ id, organizationId: 'org-1', projectId });
    for (const [id, projectId] of [
      ['t1', 'p1'],
      ['t2', 'p2'],
    ]) {
      queryClient.setQueryData(keys.detail.byId(id), task(id, projectId));
    }

    removeEntityDetailsBelow(taskType, 'p1');
    expect(queryClient.getQueryData(keys.detail.byId('t1'))).toBeUndefined();
    expect(queryClient.getQueryData(keys.detail.byId('t2'))).toEqual(task('t2', 'p2'));

    // A frame without a channel identifies the organization, an ancestor of every row.
    removeEntityDetailsBelow(taskType, 'org-1');
    expect(queryClient.getQueryData(keys.detail.byId('t2'))).toBeUndefined();
  });
});

describe('filtered list refetch for a new row', () => {
  afterEach(() => {
    queryClient.clear();
    vi.restoreAllMocks();
  });

  const commentKeys = createEntityKeys<{ itemId?: string }>(comment);
  const newComment = { id: 'comment-2', organizationId: 'org-1', itemId: 'item-1' };
  const listKey = (filters: Record<string, unknown>) => [...commentKeys.list.org('org-1'), filters];

  function registerComments(items: { id: string; organizationId: string; itemId?: string }[]) {
    registerEntityQueryKeys(commentKeys, async () => ({ results: items, totalSize: items.length }));
    registerEqualityFilterKeys(comment, ['itemId']);
  }

  function primeLists(filtersByName: Record<string, Record<string, unknown>>) {
    for (const filters of Object.values(filtersByName)) {
      queryClient.setQueryData(listKey(filters), { results: [], totalSize: 0 });
    }
  }

  const isInvalidated = (filters: Record<string, unknown>) => queryClient.getQueryState(listKey(filters))?.isInvalidated;

  const lists = {
    otherItem: { itemId: 'item-2' },
    otherItemSorted: { itemId: 'item-2', orderBy: 'createdAt desc', limit: 20 },
    sameItem: { itemId: 'item-1' },
    otherItemSearch: { itemId: 'item-2', q: 'hello' },
    otherItemUndeclared: { itemId: 'item-2', authorId: 'user-1' },
    sameItemSearch: { itemId: 'item-1', q: 'hello' },
    sameItemUndeclared: { itemId: 'item-1', authorId: 'user-1' },
    noItem: { orderBy: 'createdAt desc' },
  };

  it('refetches after a delta fetch only the lists that one of the new rows can belong to', async () => {
    registerComments([newComment, { id: 'comment-3', organizationId: 'org-1', itemId: 'item-3' }]);
    primeLists({ ...lists, thirdItem: { itemId: 'item-3' } });

    await readRange(comment, 'org-1', { afterSeq: 8, untilSeq: 10 });

    expect(isInvalidated(lists.otherItem)).toBe(false);
    expect(isInvalidated(lists.otherItemSorted)).toBe(false);
    expect(isInvalidated(lists.sameItem)).toBe(true);
    expect(isInvalidated({ itemId: 'item-3' })).toBe(true);
    // Filters combine with AND: a list of another item excludes the row despite a search or another filter.
    expect(isInvalidated(lists.otherItemSearch)).toBe(false);
    expect(isInvalidated(lists.otherItemUndeclared)).toBe(false);
    expect(isInvalidated(lists.sameItemSearch)).toBe(true);
    expect(isInvalidated(lists.sameItemUndeclared)).toBe(true);
    expect(isInvalidated(lists.noItem)).toBe(true);
  });

  it('refetches a filtered list it cannot rule a new row out of: the row lacks the declared field, or the type declares none', async () => {
    registerComments([{ id: 'comment-4', organizationId: 'org-1' }]);
    primeLists({ otherItem: lists.otherItem });
    await readRange(comment, 'org-1', { afterSeq: 10, untilSeq: 11 });
    expect(isInvalidated(lists.otherItem)).toBe(true);

    const taskKeys = createEntityKeys<Record<string, never>>(taskType);
    registerEntityQueryKeys(taskKeys, async () => ({
      results: [{ id: 'task-9', organizationId: 'org-1', projectId: 'project-1', itemId: 'item-1' }],
      totalSize: 1,
    }));
    const otherItemTaskKey = [...taskKeys.list.org('org-1'), { itemId: 'item-2' }];
    queryClient.setQueryData(otherItemTaskKey, { results: [], totalSize: 0 });
    await readRange(taskType, 'org-1', { afterSeq: 11, untilSeq: 12 });
    expect(queryClient.getQueryState(otherItemTaskKey)?.isInvalidated).toBe(true);
  });
});
