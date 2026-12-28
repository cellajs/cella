// review:unreviewed

import { type ArrayDelta, isArrayDelta } from './array-delta.ts';

/** How many ids a set delta's `add` or `remove` holds at most, unless a product's schema sets its own bound. */
export const arrayDeltaMaxItems = 50;

/** The changed fields of one queued update, with the edit time of each scalar in epoch milliseconds. */
export interface FieldOps {
  ops: Record<string, unknown>;
  fieldTimestamps: Record<string, number>;
}

/** Merges two set deltas; when both include an id, the later delta wins. */
export function mergeArrayDeltas(older: ArrayDelta, newer: ArrayDelta): ArrayDelta {
  const newerIds = new Set([...newer.add, ...newer.remove]);
  return {
    add: [...older.add.filter((id) => !newerIds.has(id)), ...newer.add],
    remove: [...older.remove.filter((id) => !newerIds.has(id)), ...newer.remove],
  };
}

/**
 * Folds two queued updates for one row into a single request: newer scalar values and their times win,
 * fields present only in `older` keep their times, and overlapping set deltas merge.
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
