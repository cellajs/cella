// review:unreviewed

import { afterEach, describe, expect, it } from 'vitest';
import { stubLocalStorage } from '~/query/tests/query-client-env';

stubLocalStorage();

const { createEntityKeys } = await import('~/query/lists/create-query-keys');
const { registerEntityQueryKeys } = await import('~/query/lists/entity-query-registry');
const { queryClient } = await import('~/query/query-client');
const { registerDescriptionColumns } = await import('~/modules/common/description/description-columns');
const { patchCollaborativeDescription } = await import('~/modules/common/description/description-updater');

interface Row {
  id: string;
  organizationId: string;
  description: string | null;
  summary: string;
  name: string;
}

const keys = createEntityKeys('attachment');
registerEntityQueryKeys(keys);

const row: Row = { id: 'att-1', organizationId: 'org-1', description: 'before', summary: 'before', name: 'Photo' };
const detailKey = keys.detail.byId(row.id);
const homeKey = keys.list.home(row.organizationId);

const primeCache = () => {
  queryClient.setQueryData(detailKey, row);
  queryClient.setQueryData(homeKey, { results: [row], totalSize: 1 });
};
const detail = () => queryClient.getQueryData<Row>(detailKey);
const homeRow = () => queryClient.getQueryData<{ results: Row[] }>(homeKey)?.results[0];

afterEach(() => {
  queryClient.clear();
});

describe('registerDescriptionColumns', () => {
  it('merges the derived fields into every collaborative patch, detail and lists alike', () => {
    registerDescriptionColumns('attachment', { columns: ['summary'], derive: (description) => ({ summary: `derived ${description}` }) });
    primeCache();

    patchCollaborativeDescription('attachment', row, 'after');

    for (const patched of [detail(), homeRow()]) expect(patched).toMatchObject({ description: 'after', summary: 'derived after', name: 'Photo' });
  });
});
