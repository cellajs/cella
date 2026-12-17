// review:unreviewed

import { afterAll, describe, expect, it, vi } from 'vitest';
import { sendChange } from '#/modules/entities/helpers/send-to-stream';
import { sendHeldChangesOnStop, sendOrHoldChange } from '#/modules/entities/stream/held-changes';
import type { StreamProductEvent } from '#/modules/entities/stream/types';

// The template declares no product binding: the test adds one for `isBoundRow`.
vi.mock('shared', async (importOriginal) => {
  const shared = await importOriginal<typeof import('shared')>();
  const productBindings = [{ boundProductType: 'attachment', hostProductType: 'bundle', column: 'bundleId' }];
  return { ...shared, isBoundRow: (entityType: string, row: Record<string, unknown>) => shared.isBoundRow(entityType, row, productBindings) };
});
vi.mock('#/modules/entities/helpers/send-to-stream', () => ({ sendChange: vi.fn(async () => {}), sendMoveOuts: vi.fn(async () => {}) }));

/** A soft delete as the bus delivers it; cast: the event holds only the fields `sendOrHoldChange` reads. */
const deleteEvent = (organizationId: string, rows: Record<string, unknown>[]) =>
  ({
    type: 'attachment.deleted',
    action: 'delete',
    entityType: 'attachment',
    tenantId: 'tenant-1',
    organizationId,
    rows: rows.map((rowData, index) => ({ activityId: `act-${index}`, actorId: null, changedFields: null, stx: null, rowData })),
  }) as unknown as StreamProductEvent;

afterAll(sendHeldChangesOnStop);

describe('a bound row on the stream', () => {
  it('reaches no reader when it is deleted, and leaves the rows beside it to their readers', async () => {
    const bound = { id: 'att-bound', organizationId: 'org-1', bundleId: 'bundle-1', deletedAt: '2026-12-01T00:00:00.000Z' };
    const unbound = { id: 'att-unbound', organizationId: 'org-2', bundleId: null, deletedAt: '2026-12-01T00:00:00.000Z' };

    await sendOrHoldChange(deleteEvent('org-1', [bound]));
    expect(sendChange).not.toHaveBeenCalled();

    await sendOrHoldChange(deleteEvent('org-2', [{ ...bound, organizationId: 'org-2' }, unbound]));
    expect(vi.mocked(sendChange).mock.calls.map(([event]) => event.rows.map(({ rowData }) => rowData.id))).toEqual([['att-unbound']]);
  });
});
