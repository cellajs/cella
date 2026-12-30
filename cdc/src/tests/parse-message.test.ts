// review:unreviewed

import { entityIdColumnKey, hierarchy } from 'shared';
import { describe, expect, it } from 'vitest';
import { parseMessage } from '../pipeline/parse-message';
import { dmlMessage } from './factories';

/** Derived from the hierarchy: a row that lacks an app's ancestor column fires the missing-ancestor warning. */
const ancestorIdColumns = Object.fromEntries(
  hierarchy
    .getOrderedAncestors('attachment')
    .map((ancestor) => [entityIdColumnKey(ancestor).replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`), `${ancestor}-1`]),
);

/** Raw pgoutput rows are snake_case. */
function attachmentRow(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return { id: 'att-1', ...ancestorIdColumns, created_at: '2026-07-01T10:00:00.000Z', ...overrides };
}

describe('parseMessage: removed tombstones', () => {
  // The retention job removes tombstones every client already learned of; their removal must not reach anyone again.
  it('drops the hard delete of a tombstone and keeps the hard delete of an existing row', () => {
    const tombstone = parseMessage(dmlMessage('delete', 'attachments', attachmentRow({ deleted_at: '2026-06-01T10:00:00.000Z' })));
    const live = parseMessage(dmlMessage('delete', 'attachments', attachmentRow({ deleted_at: null })));

    expect(tombstone).toBeNull();
    expect(live?.activity.action).toBe('delete');
  });
});

describe('parseMessage: updates', () => {
  // A hierarchy change adds an ancestor column: a throw for the changes written before it would stall the replication.
  it('reads an ancestor column that a change predates as null, and as no move', () => {
    const stored = { id: 'att-1', name: 'Report' };
    const parsed = parseMessage(dmlMessage('update', 'attachments', { ...stored, name: 'Renamed' }, stored));

    const noAncestors = Object.fromEntries(hierarchy.getOrderedAncestors('attachment').map((ancestor) => [entityIdColumnKey(ancestor), null]));
    expect(parsed?.rowData).toMatchObject(noAncestors);
    expect(parsed?.movedFrom).toBeUndefined();
  });

  // A write that changes no field still moves updated_at and the `stx`.
  it('records no activity for an update of only updatedAt and the `stx`, and the fields of the diff for any other', () => {
    const stored = attachmentRow({
      name: 'Report',
      updated_at: '2026-07-01T10:00:00.000Z',
      stx: { fieldTimestamps: {} },
    });
    const touched = { ...stored, updated_at: '2026-07-01T10:05:00.000Z', stx: { fieldTimestamps: { name: 1 } } };

    expect(parseMessage(dmlMessage('update', 'attachments', touched, stored))).toBeNull();
    expect(parseMessage(dmlMessage('update', 'attachments', { ...touched, name: 'Renamed' }, stored))?.activity.changedFields).toEqual([
      'name',
      'updatedAt',
    ]);
  });

  // One ending, one name: the stream, the activities and the bus all call a soft delete a delete.
  it('records a soft delete as a delete carrying the tombstone and the row before it, and drops a later update of the tombstone', () => {
    const live = attachmentRow({ deleted_at: null });
    const tombstone = { ...live, deleted_at: '2026-07-02T10:00:00.000Z' };

    const parsed = parseMessage(dmlMessage('update', 'attachments', tombstone, live));
    expect(parsed?.activity).toMatchObject({ action: 'delete', type: 'attachment.deleted', changedFields: null });
    expect(parsed?.rowData.deletedAt).toBe('2026-07-02T10:00:00.000Z');
    expect(parsed?.oldRowData?.deletedAt).toBeNull();
    expect(parseMessage(dmlMessage('update', 'attachments', { ...tombstone, name: 'Renamed' }, tombstone))).toBeNull();
  });
});
