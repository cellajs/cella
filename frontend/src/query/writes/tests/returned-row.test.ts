// review:unreviewed

import '~/query/tests/query-client-env';
import type { ProductEntityType } from 'shared';
import { afterEach, describe, expect, it } from 'vitest';

const { queryClient } = await import('~/query/query-client');
const { createEntityKeys } = await import('~/query/lists/create-query-keys');
const { registerEntityQueryKeys } = await import('~/query/lists/entity-query-registry');
const { writeReturnedRow } = await import('../product-update');
const { registerDescriptionColumns } = await import('~/modules/common/description/description-columns');

// The server derives `summary` from a task's description; 'task' is synthetic, hence the cast.
const task = 'task' as ProductEntityType;
registerDescriptionColumns(task, { columns: ['summary'] });
const keys = createEntityKeys(task);
registerEntityQueryKeys(keys, async () => ({ results: [], totalSize: 0 }));

describe('writeReturnedRow', () => {
  const stx = { fieldTimestamps: { description: 100 } };
  const cached = {
    id: 'e1',
    entityType: task,
    organizationId: 'org-1',
    name: 'Typed meanwhile',
    status: 'open',
    description: 'old',
    summary: 'old',
    labels: ['mine'],
    stx,
    updatedAt: '2026-01-01',
  };
  const returned = {
    ...cached,
    name: 'Server name',
    status: 'done elsewhere',
    description: 'new',
    summary: 'new summary',
    labels: ['server'],
    stx: { fieldTimestamps: { description: 200 } },
    updatedAt: '2026-01-02',
  };
  /** The cached row once the response of a settled write is written over it. */
  const settle = (server = returned) => {
    queryClient.setQueryData(keys.detail.byId('e1'), cached);
    writeReturnedRow(server, { skipKeys: ['labels'] });
    return queryClient.getQueryData(keys.detail.byId('e1'));
  };

  afterEach(() => queryClient.clear());

  it('takes every field of the stored row once no other edit of the row is queued, but the skipped keys and a description the server did not write', () => {
    // `labels` is skipped like the stubbed relations of a lite response.
    expect(settle()).toEqual({ ...returned, labels: ['mine'] });

    // A response that carries the cached copy's description time did not write it: a collaborative patch survives.
    expect(settle({ ...returned, description: 'lagging', stx })).toMatchObject({ status: 'done elsewhere', description: 'old' });
  });

  it('leaves the row as it is while another edit of it is queued, so its optimistic value survives', () => {
    queryClient.getMutationCache().build(
      queryClient,
      { mutationKey: ['task', 'update'] },
      {
        context: undefined,
        data: undefined,
        error: null,
        failureCount: 0,
        failureReason: null,
        isPaused: true,
        status: 'pending',
        variables: { id: 'e1', ops: { name: 'Typed meanwhile' } },
        submittedAt: Date.now(),
      },
    );

    expect(settle()).toEqual(cached);
  });
});
