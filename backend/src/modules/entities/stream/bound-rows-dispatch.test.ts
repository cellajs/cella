import { afterAll, describe, expect, it, vi } from 'vitest';
import { dispatchChange } from '#/modules/entities/helpers/dispatch-to-stream';
import { bundleChange, closeChangeBundles } from '#/modules/entities/stream/change-bundles';
import type { StreamProductEvent } from '#/modules/entities/stream/types';

// The stream judges rows with `isBoundRow`, here under one binding the template lacks: attachments to a bundle by `bundleId`.
vi.mock('shared', async (importOriginal) => {
  const shared = await importOriginal<typeof import('shared')>();
  const productBindings = [{ boundProductType: 'attachment', hostProductType: 'bundle', column: 'bundleId' }];
  return { ...shared, isBoundRow: (entityType: string, row: Record<string, unknown>) => shared.isBoundRow(entityType, row, productBindings) };
});
vi.mock('#/modules/entities/helpers/dispatch-to-stream', () => ({ dispatchChange: vi.fn(async () => {}), dispatchMoveOuts: vi.fn(async () => {}) }));

/**
 * A soft delete as the bus delivers it: a delete carries no seq, and goes to every reader its rows pass. Cast: the event
 * holds only the fields the bundler reads.
 */
const deleteEvent = (organizationId: string, rows: Record<string, unknown>[]) =>
  ({
    type: 'attachment.deleted',
    action: 'delete',
    entityType: 'attachment',
    tenantId: 'tenant-1',
    organizationId,
    rows: rows.map((rowData, index) => ({ activityId: `act-${index}`, actorId: null, changedFields: null, stx: null, rowData })),
  }) as unknown as StreamProductEvent;

afterAll(closeChangeBundles);

describe('a bound row on the stream', () => {
  it('reaches no reader when it is deleted, and leaves the rows beside it to their readers', async () => {
    const bound = { id: 'att-bound', organizationId: 'org-1', bundleId: 'bundle-1', deletedAt: '2026-12-01T00:00:00.000Z' };
    const unbound = { id: 'att-unbound', organizationId: 'org-2', bundleId: null, deletedAt: '2026-12-01T00:00:00.000Z' };

    await bundleChange(deleteEvent('org-1', [bound]));
    expect(dispatchChange).not.toHaveBeenCalled();

    await bundleChange(deleteEvent('org-2', [{ ...bound, organizationId: 'org-2' }, unbound]));
    expect(vi.mocked(dispatchChange).mock.calls.map(([event]) => event.rows.map(({ rowData }) => rowData.id))).toEqual([['att-unbound']]);
  });
});
