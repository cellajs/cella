// review:unreviewed

import { type ArrayDelta, isArrayDelta } from './array-delta.ts';

/** How many ids a set delta's `add` or `remove` holds at most, unless a product's schema sets its own bound. */
export const arrayDeltaMaxItems = 50;

/** The changed fields of one queued update, with the HLC timestamp of each scalar. */
export interface FieldOps {
  ops: Record<string, unknown>;
  fieldTimestamps: Record<string, string>;
}

/** Two set deltas as one: where both name an id, the later one decides. */
export function mergeArrayDeltas(older: ArrayDelta, newer: ArrayDelta): ArrayDelta {
  const newerIds = new Set([...newer.add, ...newer.remove]);
  return {
    add: [...older.add.filter((id) => !newerIds.has(id)), ...newer.add],
    remove: [...older.remove.filter((id) => !newerIds.has(id)), ...newer.remove],
  };
}

/**
 * Two replayed updates of one row as one request: a scalar takes the newer value with its HLC timestamp, a field only the older
 * one names keeps its own HLC timestamp, and a set delta both carry merges. The server then decides each field as it would for
 * the update that wrote it last: the stored values match those of the two sent in turn.
 */
export function foldUpdates(older: FieldOps, newer: FieldOps): FieldOps {
  const ops = { ...older.ops, ...newer.ops };
  for (const [key, value] of Object.entries(newer.ops)) {
    const earlier = older.ops[key];
    if (isArrayDelta(value) && isArrayDelta(earlier)) ops[key] = mergeArrayDeltas(earlier, value);
  }
  return { ops, fieldTimestamps: { ...older.fieldTimestamps, ...newer.fieldTimestamps } };
}

/** Whether a set delta in `ops` holds more ids than a request may carry. */
export const exceedsDeltaBound = (ops: Record<string, unknown>): boolean =>
  Object.values(ops).some((value) => isArrayDelta(value) && Math.max(value.add.length, value.remove.length) > arrayDeltaMaxItems);
