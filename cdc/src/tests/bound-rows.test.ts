// review:unreviewed

import { describe, expect, it, vi } from 'vitest';
import { planFlushDeltas } from '../utils/plan-flush-deltas';
import { tableChange, tableMetaOf } from './factories';

// `isBoundRow` under a product binding the template lacks: attachments bound to a bundle by `bundleId`.
vi.mock('shared', async (importOriginal) => {
  const shared = await importOriginal<typeof import('shared')>();
  const productBindings = [{ boundProductType: 'attachment', hostProductType: 'bundle', column: 'bundleId' }];
  return { ...shared, isBoundRow: (entityType: string, row: Record<string, unknown>) => shared.isBoundRow(entityType, row, productBindings) };
});

const attachment = tableMetaOf('entity', 'attachment');
const createdAt = '2026-12-01T00:00:00.000Z';
const bound = { id: 'att-bound', organizationId: 'org-1', bundleId: 'bundle-1', createdAt, updatedAt: createdAt };
const unbound = { id: 'att-unbound', organizationId: 'org-1', bundleId: null, createdAt, updatedAt: createdAt };

describe('a bound row in CDC', () => {
  it('gets no sequence value and moves no counter or activity time on create, update or soft delete, beside a row that does', () => {
    const plan = planFlushDeltas([
      tableChange({ tableMeta: attachment, action: 'create', rowData: bound }),
      tableChange({ tableMeta: attachment, action: 'update', rowData: { ...bound, name: 'renamed' }, oldRowData: bound }),
      tableChange({ tableMeta: attachment, action: 'delete', rowData: { ...bound, deletedAt: createdAt }, oldRowData: bound }),
      tableChange({ tableMeta: attachment, action: 'create', rowData: unbound }),
    ]);

    expect(plan.organizationSequenceGroups.flatMap(({ changes }) => changes.map(({ result }) => result.rowData.id))).toEqual(['att-unbound']);
    expect(plan.countDeltasByChannelKey.get('org-1')).toEqual({
      'e:c:attachment': 1,
      'e:c:h:attachment': 1,
      'e:li:h:attachment': Date.parse(createdAt),
    });
  });
});
