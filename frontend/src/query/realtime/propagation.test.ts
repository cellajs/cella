import '~/query/tests/query-client-env';
import type { ProductEntityType } from 'shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ItemData } from '~/query/basic/types';

// Synthetic app: 'label' is a product embedded on the 'task' product, both homed at 'project'.
// Base cella configures no embeddings, so the relationship only exists in this file's mock.
vi.mock('shared', async (importOriginal) => {
  const actual = await importOriginal<typeof import('shared')>();
  const roles = actual.createRoleRegistry(['member'] as const);
  const hierarchy = actual
    .createEntityHierarchy(roles)
    .user()
    .organization({ roles: roles.all })
    .channel('project', { parent: 'organization', roles: roles.all })
    .product('task', { parent: 'project' })
    .product('label', { parent: 'project' })
    .build();
  return {
    ...actual,
    appConfig: {
      channelEntityTypes: hierarchy.channelTypes,
      entityIdColumnKeys: hierarchy.idColumnKeys,
      productEmbeddings: [{ embeddedProductType: 'label', hostProductType: 'task', hostColumn: 'labels' }],
    },
    hierarchy,
    isChannel: hierarchy.isChannel,
    isProduct: hierarchy.isProduct,
  };
});
vi.mock('~/modules/common/toaster/toaster', () => ({ toaster: { info: vi.fn(), error: vi.fn() } }));

const { createProductKeys } = await import('~/query/basic/create-query-keys');
const { registerEntityQueryKeys } = await import('~/query/basic/entity-query-registry');
const { queryClient } = await import('~/query/query-client');
const { propagateEmbeddedProduct } = await import('~/query/realtime/propagation');
const { patchRow, restoreRow, writeAnsweredRow } = await import('~/query/offline/product-update');
const { productDeleteOptions } = await import('~/query/offline/product-delete');
const { removeCreatedRows, writeCreatedRows } = await import('~/query/offline/product-create');
const { createStxForDelete } = await import('~/query/offline/stx-utils');

// The synthetic 'label' and 'task' types exist only in this file's shared mock, hence the casts.
const labelType = 'label' as ProductEntityType;
const taskType = 'task' as ProductEntityType;
const org = 'org-1';
const project = 'project-1';

const labelKeys = createProductKeys<Record<string, never>>(labelType);
const taskKeys = createProductKeys<Record<string, never>>(taskType);
const flatKey = taskKeys.list.home(org, project);

beforeEach(() => {
  registerEntityQueryKeys(taskKeys, async () => ({ results: [], totalSize: 0 }));
  registerEntityQueryKeys(labelKeys, async () => ({ results: [], totalSize: 0 }));
});
afterEach(() => queryClient.clear());

describe('propagateEmbeddedProduct', () => {
  const infiniteKey = [...taskKeys.list.org(org), { q: '' }];

  const label = (id: string, name: string, updatedAt: string) => ({ id, name, updatedAt });

  it('replaces an embedded copy only with a strictly newer row', () => {
    queryClient.setQueryData(labelKeys.detail.byId('l1'), label('l1', 'new', '2026-02-01'));
    queryClient.setQueryData(labelKeys.detail.byId('l2'), label('l2', 'fresh', '2026-01-01'));
    queryClient.setQueryData(infiniteKey, {
      pages: [{ results: [{ id: 't1', labels: [label('l1', 'old', '2026-01-01'), label('l2', 'local edit', '2026-01-01')] }], totalSize: 1 }],
      pageParams: [''],
    });

    propagateEmbeddedProduct(labelType, ['l1', 'l2'], 'update');

    // A copy as new as the fresh row may carry a concurrent edit, so it stays.
    const after = queryClient.getQueryData<{ pages: { results: ItemData[] }[] }>(infiniteKey);
    expect(after?.pages[0].results[0]).toEqual({ id: 't1', labels: [label('l1', 'new', '2026-02-01'), label('l2', 'local edit', '2026-01-01')] });
  });

  it('strips a removed id from id arrays, embedded copies and single object columns', () => {
    queryClient.setQueryData(flatKey, {
      results: [
        { id: 't1', labels: ['l1', 'l2'] },
        { id: 't2', labels: [label('l1', 'gone', '2026-01-01')] },
        { id: 't3', labels: label('l1', 'gone', '2026-01-01') },
        { id: 't4', labels: ['l2'] },
      ],
      totalSize: 4,
    });
    queryClient.setQueryData(taskKeys.detail.byId('t1'), { id: 't1', labels: ['l1'] });
    const untouched = queryClient.getQueryData<{ results: ItemData[] }>(flatKey)?.results[3];

    propagateEmbeddedProduct(labelType, ['l1'], 'remove');

    const after = queryClient.getQueryData<{ results: ItemData[]; totalSize: number }>(flatKey);
    expect(after).toEqual({
      results: [
        { id: 't1', labels: ['l2'] },
        { id: 't2', labels: [] },
        { id: 't3', labels: null },
        { id: 't4', labels: ['l2'] },
      ],
      totalSize: 4,
    });
    expect(after?.results[3]).toBe(untouched);
    expect(queryClient.getQueryData(taskKeys.detail.byId('t1'))).toEqual({ id: 't1', labels: [] });
  });

  it('keeps the host itself when every copy is as new as the fresh row', () => {
    queryClient.setQueryData(labelKeys.detail.byId('l1'), label('l1', 'moved', '2026-01-01'));
    queryClient.setQueryData(flatKey, { results: [{ id: 't1', labels: [label('l1', 'same age', '2026-01-01')] }], totalSize: 1 });
    const before = queryClient.getQueryData<{ results: ItemData[] }>(flatKey)?.results[0];

    propagateEmbeddedProduct(labelType, ['l1'], 'update');

    expect(queryClient.getQueryData<{ results: ItemData[] }>(flatKey)?.results[0]).toBe(before);
  });
});

describe('the write steps of an embedded product', () => {
  const labelRow = (name: string, updatedAt: string) => ({
    id: 'l1',
    entityType: labelType,
    organizationId: org,
    projectId: project,
    name,
    updatedAt,
  });
  const hostCopies = () => queryClient.getQueryData<{ results: { labels: ItemData[] }[] }>(flatKey)?.results[0].labels;
  // A host's detail holds the same copies as its lists.
  const hostDetailKey = taskKeys.detail.byId('t1');
  const hostsInvalidated = () => [flatKey, hostDetailKey].every((key) => queryClient.getQueryState(key)?.isInvalidated);

  beforeEach(() => {
    queryClient.setQueryData(labelKeys.list.home(org, project), { results: [labelRow('old', '2026-01-01')], totalSize: 1 });
    queryClient.setQueryData(flatKey, { results: [{ id: 't1', labels: [labelRow('old', '2026-01-01')] }], totalSize: 1 });
    queryClient.setQueryData(hostDetailKey, { id: 't1', organizationId: org, labels: [labelRow('old', '2026-01-01')] });
  });

  it('writes an update and its answer into the host copies, and reads the hosts again after a rollback', () => {
    const previous = patchRow(labelType, 'l1', { name: 'patched' });
    expect(hostCopies()).toMatchObject([{ name: 'patched' }]);

    expect(previous && restoreRow(previous)).toBe(true);
    expect(hostsInvalidated()).toBe(true);

    writeAnsweredRow(labelRow('stored', '2999-01-01'), { mutatedKeys: ['name'] });
    expect(hostCopies()).toMatchObject([{ name: 'stored' }]);
  });

  it('strips the host copies as a delete is made, and reads the hosts again once the server refuses it', async () => {
    let answer: (value: { rejectedIds: string[] }) => void = () => {};
    const send = vi.fn(() => new Promise<{ rejectedIds: string[] }>((resolve) => (answer = resolve)));
    const mutation = queryClient.getMutationCache().build(queryClient, productDeleteOptions({ keys: labelKeys, send }));
    const deleted = mutation.execute({ tenantId: 'tenant-1', organizationId: org, rows: [labelRow('old', '2026-01-01')], stx: createStxForDelete() });

    await vi.waitFor(() => expect(send).toHaveBeenCalled());
    expect(hostCopies()).toEqual([]);

    answer({ rejectedIds: ['l1'] });
    await deleted;
    expect(hostsInvalidated()).toBe(true);
  });

  it('reads the hosts again after a create fails, or when its answer lacks a row', () => {
    writeCreatedRows(labelType, org, { stored: [labelRow('stored', '2026-02-01')], optimistic: [labelRow('old', '2026-01-01')] });
    expect(hostsInvalidated()).toBe(false);

    writeCreatedRows(labelType, org, { stored: [], optimistic: [labelRow('old', '2026-01-01')] });
    expect(hostsInvalidated()).toBe(true);

    queryClient.setQueryData(flatKey, { results: [], totalSize: 0 });
    removeCreatedRows(labelType, org);
    expect(hostsInvalidated()).toBe(true);
  });
});
