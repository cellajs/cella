// review:unreviewed

import type { ProductEntityType } from 'shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SeqRange } from '~/query/lists/entity-query-registry';
import { stubLocalStorage } from '~/query/tests/query-client-env';

vi.mock('shared', async (importOriginal) => {
  const actual = await importOriginal<typeof import('shared')>();
  const roles = actual.createRoleRegistry(['member'] as const);
  const hierarchy = actual
    .createEntityHierarchy(roles)
    .user()
    .organization({ roles: roles.all, broughtAlongRole: 'member' })
    .channel('project', { parent: 'organization', roles: roles.all })
    .product('task', { parent: 'project' })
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

stubLocalStorage();

const { createEntityKeys } = await import('~/query/lists/create-query-keys');
const { registerEntityQueryKeys } = await import('~/query/lists/entity-query-registry');
const { queryClient } = await import('~/query/query-client');
const { registerDescriptionColumns } = await import('~/modules/common/description/description-columns');
const { patchCollaborativeDescription } = await import('~/modules/common/description/description-updater');
const { fetchRange, writeServerRows } = await import('~/query/sync/cache-ops');

// The synthetic 'task' type exists only in this file's shared mock, hence the cast.
const task = 'task' as ProductEntityType;

/** Reads a range and writes its rows, as a flush does. */
async function readRange(productType: ProductEntityType, organizationId: string, tenantId: string, range: SeqRange) {
  const answer = await fetchRange({ organizationId, productType, ...range }, tenantId);
  writeServerRows(productType, answer.rows, organizationId);
  return answer;
}

interface TaskRow {
  id: string;
  organizationId: string;
  projectId: string;
  name: string;
  description: string | null;
  summary?: string;
  stx: { mutationId: string; sourceId: string; fieldTimestamps: Record<string, string> };
}

const keys = createEntityKeys<{ q?: string }>(task);
const detailKey = keys.detail.byId('task-1');
const homeKey = keys.list.home('org-1', 'project-1');
const filteredKey = [...keys.list.org('org-1'), { q: '' }];

const row = (description: string | null, overrides: Partial<TaskRow> = {}): TaskRow => ({
  id: 'task-1',
  organizationId: 'org-1',
  projectId: 'project-1',
  name: 'Task',
  description,
  stx: { mutationId: 'm-1', sourceId: 'other-tab', fieldTimestamps: { description: 'T1' } },
  ...overrides,
});

const written = (fieldTimestamps: Record<string, string>) => ({ mutationId: 'm-2', sourceId: 'other-tab', fieldTimestamps });

const listOf = (item: TaskRow) => ({ results: [item], totalSize: 1 });
const detail = () => queryClient.getQueryData<TaskRow>(detailKey);
const homeRow = () => queryClient.getQueryData<{ results: TaskRow[] }>(homeKey)?.results[0];
const filteredRow = () => queryClient.getQueryData<{ results: TaskRow[] }>(filteredKey)?.results[0];

/** The range fetch answers with these rows: the path a stream change or a catchup gap takes. */
function serverReturns(...items: TaskRow[]) {
  registerEntityQueryKeys(keys, async () => ({ results: items, totalSize: items.length }));
}

function primeCaches(item: TaskRow, { withDetail = true } = {}) {
  if (withDetail) queryClient.setQueryData(detailKey, item);
  queryClient.setQueryData(homeKey, listOf(item));
  queryClient.setQueryData(filteredKey, listOf(item));
}

function buildPendingUpdate(id: string) {
  queryClient.getMutationCache().build(
    queryClient,
    { mutationKey: [task, 'update'], mutationFn: async () => null },
    {
      context: undefined,
      data: undefined,
      error: null,
      failureCount: 0,
      failureReason: null,
      isPaused: false,
      status: 'pending',
      variables: { id },
      submittedAt: Date.now(),
    },
  );
}

afterEach(() => {
  registerDescriptionColumns(task, { columns: [] });
  queryClient.clear();
});

describe('a remote change of a row with a pending mutation', () => {
  it('stays out of every cache until the mutation settles', async () => {
    primeCaches(row('optimistic'));
    buildPendingUpdate('task-1');
    serverReturns(row('server', { stx: written({ description: 'T2' }) }));

    const { status } = await readRange(task, 'org-1', 'tenant-1', { afterSeq: 4, untilSeq: 5 });

    expect(status).toBe('ok');
    for (const cached of [detail(), homeRow(), filteredRow()]) expect(cached?.description).toBe('optimistic');
  });
});

describe('Yjs-owned fields on a server row', () => {
  it.each([{ withDetail: true }, { withDetail: false }])(
    'keeps a collaborative patch in every cached copy over a read that lags the relay, detail cached: $withDetail',
    async ({ withDetail }) => {
      primeCaches(row('older'), { withDetail });
      patchCollaborativeDescription(task, row('older'), 'newer');
      // The relay has not materialized yet: the server row holds the older body under the primed row's HLC timestamp.
      serverReturns(row('older'));

      await readRange(task, 'org-1', 'tenant-1', { afterSeq: 4, untilSeq: 5 });

      const copies = [detail(), homeRow(), filteredRow()].filter((copy) => copy !== undefined);
      expect(copies).toHaveLength(withDetail ? 3 : 2);
      for (const copy of copies) expect(copy.description).toBe('newer');
    },
  );

  it('takes the description from a server write of it, which carries a new HLC timestamp', async () => {
    primeCaches(row('older'));
    patchCollaborativeDescription(task, row('older'), 'newer');
    serverReturns(row('saved', { stx: written({ description: 'T2' }) }));

    await readRange(task, 'org-1', 'tenant-1', { afterSeq: 4, untilSeq: 5 });

    for (const cached of [detail(), homeRow(), filteredRow()]) {
      expect(cached).toMatchObject({ description: 'saved', stx: { fieldTimestamps: { description: 'T2' } } });
    }
  });

  it('keeps a patch on a row never edited since its create when another field is written meanwhile', async () => {
    primeCaches(row('created', { stx: written({}) }));
    patchCollaborativeDescription(task, row('created', { stx: written({}) }), 'edited');
    // Another user's write of a different field: the stale row gives that field alone a new HLC timestamp.
    serverReturns(row('created', { name: 'Reordered', stx: written({ name: 'T5' }) }));

    await readRange(task, 'org-1', 'tenant-1', { afterSeq: 4, untilSeq: 5 });

    expect(detail()).toMatchObject({ description: 'edited', name: 'Reordered' });
    expect(homeRow()).toMatchObject({ description: 'edited', name: 'Reordered' });
  });

  it('applies an incoming row that carries no stx at all', async () => {
    primeCaches(row('local', { stx: written({}) }));
    const { stx: _stx, ...withoutStx } = row('server');
    serverReturns(withoutStx as TaskRow);

    await readRange(task, 'org-1', 'tenant-1', { afterSeq: 4, untilSeq: 5 });

    expect(detail()?.description).toBe('server');
    expect(homeRow()?.description).toBe('server');
  });

  it('guards a derived field by the description HLC timestamp', async () => {
    registerDescriptionColumns(task, { columns: ['summary'] });
    primeCaches(row('patched', { summary: 'patched summary' }));
    serverReturns(row('older', { summary: 'older summary' }));

    await readRange(task, 'org-1', 'tenant-1', { afterSeq: 4, untilSeq: 5 });
    expect(homeRow()).toMatchObject({ description: 'patched', summary: 'patched summary' });

    serverReturns(row('saved', { summary: 'saved summary', stx: written({ description: 'T2' }) }));
    await readRange(task, 'org-1', 'tenant-1', { afterSeq: 5, untilSeq: 6 });
    expect(homeRow()).toMatchObject({ description: 'saved', summary: 'saved summary' });
    expect(detail()).toMatchObject({ description: 'saved', summary: 'saved summary' });
  });
});
