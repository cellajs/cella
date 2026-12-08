import '~/query/tests/query-client-env';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createProductKeys } from '~/query/basic/create-query-keys';
import type { ItemData, OrgRoutableItemData } from '~/query/basic/types';

// Base cella has only org-homed attachments; a real builder instance with an org-only hierarchy
// keeps home resolution (deepest non-null ancestor, org for org-homed rows) deterministic here.
vi.mock('shared', async (importOriginal) => {
  const actual = await importOriginal<typeof import('shared')>();
  const roles = actual.createRoleRegistry(['member'] as const);
  const hierarchy = actual
    .createEntityHierarchy(roles)
    .user()
    .organization({ roles: roles.all })
    .product('attachment', { parent: 'organization' })
    .build();
  return {
    ...actual,
    appConfig: { channelEntityTypes: hierarchy.channelTypes, entityIdColumnKeys: hierarchy.idColumnKeys },
    hierarchy,
    isChannel: hierarchy.isChannel,
    isProduct: hierarchy.isProduct,
  };
});

// The list writers write through the module-singleton queryClient, so tests use that instance.
const { queryClient } = await import('~/query/query-client');
const { overwriteRows, spliceEntitiesIntoListCaches } = await import('~/query/basic/apply-entity-to-lists');

const orgId = 'org-1';

const { registerEntityQueryKeys } = await import('~/query/basic/entity-query-registry');
const keys = createProductKeys('attachment');
registerEntityQueryKeys(keys);

const homeKey = ['attachment', 'list', orgId, orgId];
const filteredKey = ['attachment', 'list', orgId, { q: 'foo' }];

const row = (id: string, extra: Record<string, unknown> = {}): OrgRoutableItemData => ({
  id,
  entityType: 'attachment',
  organizationId: orgId,
  ...extra,
});

describe('spliceEntitiesIntoListCaches: canonical-home policy', () => {
  afterEach(() => queryClient.clear());

  it('puts a new row into its canonical home list only, never a filtered list, and updates a row in every list that holds it', () => {
    queryClient.setQueryData(homeKey, { results: [], totalSize: 0 });
    queryClient.setQueryData(filteredKey, { pages: [{ results: [], totalSize: 0 }], pageParams: [{ page: 0 }] });

    const inserted = spliceEntitiesIntoListCaches('attachment', orgId, [row('a')]);

    const home = () => queryClient.getQueryData<{ results: ItemData[]; totalSize: number }>(homeKey);
    const filtered = () => queryClient.getQueryData<{ pages: { results: ItemData[]; totalSize: number }[] }>(filteredKey);
    expect(home()).toMatchObject({ results: [{ id: 'a' }], totalSize: 1 });
    // The search list did not gain the row: its server-side filter cannot be checked here.
    expect(filtered()?.pages[0]).toEqual({ results: [], totalSize: 0 });
    expect(inserted).toEqual({ seen: new Set(), spliced: new Set(['a']), sawFilteredList: true });

    // Once the search list holds the row too, an update reaches both, without an insert or a total drift.
    queryClient.setQueryData(filteredKey, { pages: [{ results: [row('a', { name: 'old' })], totalSize: 1 }], pageParams: [{ page: 0 }] });
    const updated = spliceEntitiesIntoListCaches('attachment', orgId, [row('a', { name: 'new' })]);

    expect(home()).toMatchObject({ results: [{ id: 'a', name: 'new' }], totalSize: 1 });
    expect(filtered()?.pages[0]).toMatchObject({ results: [{ id: 'a', name: 'new' }], totalSize: 1 });
    expect(updated.seen).toEqual(new Set(['a']));
  });
});

// An edit that entered its row's home list put a draft on its board, and a moved row in two homes.
describe('overwriteRows', () => {
  afterEach(() => queryClient.clear());

  it('writes a row over the copies the lists and a cached detail hold, and enters no list or detail that lacks it', () => {
    queryClient.setQueryData(homeKey, { results: [], totalSize: 0 });
    queryClient.setQueryData(filteredKey, { pages: [{ results: [row('a', { name: 'old' })], totalSize: 1 }], pageParams: [{ page: 0 }] });
    queryClient.setQueryData(keys.detail.byId('a'), row('a', { name: 'old' }));

    overwriteRows([row('a', { name: 'new' }), row('b')]);

    expect(queryClient.getQueryData(homeKey)).toEqual({ results: [], totalSize: 0 });
    expect(queryClient.getQueryData<{ pages: { results: ItemData[] }[] }>(filteredKey)?.pages[0].results).toMatchObject([{ id: 'a', name: 'new' }]);
    expect(queryClient.getQueryData(keys.detail.byId('a'))).toMatchObject({ name: 'new' });
    expect(queryClient.getQueryData(keys.detail.byId('b'))).toBeUndefined();
  });
});
