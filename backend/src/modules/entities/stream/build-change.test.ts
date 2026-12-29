// review:unreviewed

import { hierarchy } from 'shared';
import { describe, expect, it } from 'vitest';
import type { ActivityRow } from '#/lib/activity-bus';
import { mockProductEvent } from '#/modules/entities/stream/tests/product-event';
import { buildMoveOut, buildStreamChange } from './build-change';
import { maxStreamChangeRows } from './frames';

const org = 'org-build-change';
const orgHome = hierarchy.resolveAncestorIdsAt('attachment', 'organization', { id: org });

const row = (id: string, seq?: number): ActivityRow => ({
  activityId: `act-${id}`,
  actorId: null,
  changedFields: null,
  rowData: { ...orgHome, id, organizationId: org },
  seq,
});

const rowsOf = (count: number, seqOf: (index: number) => number | undefined) =>
  Array.from({ length: count }, (_, index) => row(`a${index}`, seqOf(index)));

const eventOf = (action: 'update' | 'delete', rows: ActivityRow[]) =>
  mockProductEvent({ type: `attachment.${action}d`, action, entityType: 'attachment', organizationId: org, rows });

const frameOf = (rows: ActivityRow[]) => buildStreamChange(eventOf('update', rows), rows, 1);

/** A client fetches the range a frame gives, removes a listed row without a seq, and rereads the lane when it gets neither. */
describe('buildStreamChange: the rows and the range of a frame', () => {
  it.each([
    ['rows out of order', [row('a1', 9), row('a2', 7)], { afterSeq: 6, untilSeq: 9 }],
    ['one of two rows without a seq', [row('a1', 9), row('a2')], { afterSeq: 8, untilSeq: 9 }],
    ['rows without a seq', [row('a1'), row('a2')], { afterSeq: null, untilSeq: null }],
  ])('lists every row, and the range of those with a seq: %s', (_case, rows, range) => {
    const listed = rows.map(({ rowData, seq }) => ({ subjectId: rowData.id, seq: seq ?? null }));
    expect(buildStreamChange(eventOf('delete', rows), rows, 1)).toMatchObject({ ...range, rows: listed });
  });

  it('lists as many rows as the cap, and past it none: the range alone', () => {
    const seqOf = (index: number) => 100 + index * 2;

    expect(frameOf(rowsOf(maxStreamChangeRows, seqOf)).rows).toHaveLength(maxStreamChangeRows);
    expect(frameOf(rowsOf(maxStreamChangeRows + 1, seqOf))).toMatchObject({
      rows: null,
      afterSeq: 99,
      untilSeq: 100 + maxStreamChangeRows * 2,
    });
  });

  it('must not give a range past the cap that misses a row without a seq', () => {
    const rows = rowsOf(maxStreamChangeRows + 1, (index) => (index === 0 ? undefined : index));

    expect(buildStreamChange(eventOf('delete', rows), rows, 1)).toMatchObject({ rows: null, afterSeq: null, untilSeq: null });
  });
});

describe('buildMoveOut', () => {
  it('gives no seq and no range, although the moved rows have a seq: the subscriber may read none of them', () => {
    const moved = { ...row('a1', 7), movedFrom: { ...orgHome, id: 'a1', organizationId: org } };

    expect(buildMoveOut(eventOf('update', [moved]), [moved], 1)).toMatchObject({
      action: 'moveOut',
      afterSeq: null,
      untilSeq: null,
      rows: [{ subjectId: 'a1', seq: null }],
    });
  });
});
