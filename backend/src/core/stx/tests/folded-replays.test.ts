// review:unreviewed

import { type FieldOps, foldUpdates } from 'shared/sync/fold-updates';
import { formatHlc } from 'shared/sync/hlc';
import { describe, expect, it } from 'vitest';
import { resolveFieldOps } from '#/core/stx/resolve-update';
import type { StxBase } from '#/schemas/sync-transaction-schemas';

type Row = Record<string, unknown> & { stx: StxBase };

/** An HLC timestamp `minutes` before now, inside the clock skew bound, from the offline tab or from someone else. */
const base = Date.now() - 60 * 60_000;
const timestampAt = (minutes: number, source = 'offline-tab') => formatHlc(base + minutes * 60_000, 0, source);

/** One offline edit: its ops, each scalar timestamped at `at`. */
const edit = (at: number, ops: Record<string, unknown>): FieldOps => ({
  ops,
  fieldTimestamps: Object.fromEntries(
    Object.entries(ops)
      .filter(([, value]) => typeof value !== 'object' || value === null)
      .map(([key]) => [key, timestampAt(at)]),
  ),
});

/** The row after the server resolved one replayed update of it. */
function replay(row: Row, { ops, fieldTimestamps }: FieldOps): Row {
  const resolved = resolveFieldOps<Record<string, unknown>>(row, ops, {
    mutationId: 'replay',
    sourceId: 'offline-tab',
    fieldTimestamps,
    replayed: true,
  });
  return resolved.changed ? { ...row, ...resolved.values, stx: resolved.stx } : row;
}

/** The row as stored before the replays arrive: `remote` holds what others wrote while the tab was offline, with its HLC timestamps. */
const stored = (values: Record<string, unknown>, timestamps: Record<string, string> = {}): Row => ({
  id: 'row-1',
  ...values,
  stx: { mutationId: 'm0', sourceId: 'other-tab', fieldTimestamps: timestamps },
});

const valuesOf = ({ stx: _stx, ...values }: Row) => values;

/**
 * Each scenario: the stored row, the offline edits in the order they were made, and what the stored row must hold once
 * they are replayed. The fold must leave the same values as sending them one by one.
 */
const scenarios: { name: string; row: Row; edits: FieldOps[]; expected: Record<string, unknown> }[] = [
  {
    name: 'several edits of one field, nothing remote: the last value stands',
    row: stored({ name: 'v0' }),
    edits: [edit(1, { name: 'v1' }), edit(2, { name: 'v2' }), edit(3, { name: 'v3' })],
    expected: { name: 'v3' },
  },
  {
    name: 'a remote edit between two offline edits of one field: the newer offline edit wins',
    row: stored({ name: 'remote' }, { name: timestampAt(2, 'other-tab') }),
    edits: [edit(1, { name: 'v1' }), edit(3, { name: 'v3' })],
    expected: { name: 'v3' },
  },
  {
    name: 'a remote edit after every offline edit of the field: the remote value stays',
    row: stored({ name: 'remote' }, { name: timestampAt(9, 'other-tab') }),
    edits: [edit(1, { name: 'v1' }), edit(3, { name: 'v3' })],
    expected: { name: 'remote' },
  },
  {
    name: 'two fields, a remote edit newer than the first: that field is refused and the other is stored',
    row: stored({ name: 'remote', status: 'open' }, { name: timestampAt(2, 'other-tab') }),
    edits: [edit(1, { name: 'v1' }), edit(3, { status: 'done' })],
    expected: { name: 'remote', status: 'done' },
  },
  {
    name: 'a field only the older edit names keeps its own time, and loses to a remote edit made after it',
    row: stored({ name: 'remote', status: 'open' }, { name: timestampAt(2, 'other-tab') }),
    edits: [edit(1, { name: 'v1', status: 'review' }), edit(3, { status: 'done' })],
    expected: { name: 'remote', status: 'done' },
  },
  {
    name: 'a value set and set back: the stored value is the first one again',
    row: stored({ name: 'v0' }),
    edits: [edit(1, { name: 'v1' }), edit(2, { name: 'v0' })],
    expected: { name: 'v0' },
  },
  {
    name: 'set deltas: an id added then removed is gone, one removed and another added both apply',
    row: stored({ labels: ['a', 'b'] }),
    edits: [edit(1, { labels: { add: ['c'], remove: [] } }), edit(2, { labels: { add: ['d'], remove: ['c', 'a'] } })],
    expected: { labels: ['b', 'd'] },
  },
  {
    name: 'a set delta beside a scalar, with a remote edit that beats the scalar: the delta still applies',
    row: stored({ name: 'remote', labels: ['a'] }, { name: timestampAt(9, 'other-tab') }),
    edits: [edit(1, { name: 'v1', labels: { add: ['b'], remove: [] } }), edit(2, { labels: { add: [], remove: ['a'] } })],
    expected: { name: 'remote', labels: ['b'] },
  },
];

describe('replayed updates of one row, folded into one request', () => {
  it.each(scenarios)('$name', ({ row, edits, expected }) => {
    const oneByOne = edits.reduce(replay, row);
    const folded = replay(row, edits.reduce(foldUpdates));

    expect(valuesOf(oneByOne)).toMatchObject(expected);
    expect(valuesOf(folded)).toEqual(valuesOf(oneByOne));
  });

  // Where the two knowingly differ: the order of a set, never its members.
  it('keeps an id removed and added again in its place, where one by one moves it to the end', () => {
    const row = stored({ labels: ['a', 'b'] });
    const edits = [edit(1, { labels: { add: [], remove: ['a'] } }), edit(2, { labels: { add: ['a'], remove: [] } })];

    expect(valuesOf(edits.reduce(replay, row)).labels).toEqual(['b', 'a']);
    expect(valuesOf(replay(row, edits.reduce(foldUpdates))).labels).toEqual(['a', 'b']);
  });

  // And the HLC timestamp of a value set and set back. Folded it writes nothing: a later replay from another device is judged against the older HLC timestamp.
  it('writes nothing for a value set and set back, where one by one moves the HLC timestamp twice', () => {
    const row = stored({ name: 'v0' }, { name: timestampAt(0, 'other-tab') });
    const edits = [edit(1, { name: 'v1' }), edit(2, { name: 'v0' })];

    expect(edits.reduce(replay, row).stx.fieldTimestamps.name).toBe(timestampAt(2));
    expect(replay(row, edits.reduce(foldUpdates)).stx.fieldTimestamps.name).toBe(timestampAt(0, 'other-tab'));
  });
});
