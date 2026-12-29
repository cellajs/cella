// review:unreviewed

import { isDeepStrictEqual } from 'node:util';
import { type ArrayDelta, applyArrayDelta, isArrayDelta } from '#/core/stx/array-delta';
import type { StxBase } from '#/schemas/sync-transaction-schemas';

/** A stored row of any product table, with the times its fields were last edited at. */
export type StxRow = Record<string, unknown> & { stx: StxBase };

type ResolveDeltas<T> = { [K in keyof T]: T[K] extends ArrayDelta | undefined ? string[] | Exclude<T[K], ArrayDelta> : T[K] };

type UpdateResult<T extends Record<string, unknown>> = { changed: true; values: Partial<ResolveDeltas<T>>; stx: StxBase } | { changed: false };

/**
 * Resolves field operations on a row the enclosing transaction holds locked. A set delta always applies. A scalar field loses to an
 * edit of it made later, whenever it arrives. A field without a time counts as edited now.
 */
export function resolveFieldOps<T extends Record<string, unknown>>(entity: StxRow, ops: T, stx?: StxBase): UpdateResult<T> {
  const now = Date.now();
  const values: Record<string, unknown> = {};
  const fieldTimestamps = { ...entity.stx.fieldTimestamps };

  for (const [field, op] of Object.entries(ops)) {
    const current = entity[field];
    if (isArrayDelta(op)) {
      const held = Array.isArray(current) ? current : [];
      const next = applyArrayDelta(held, op);
      if (!isDeepStrictEqual(held, next)) values[field] = next;
      continue;
    }
    if (isDeepStrictEqual(current, op)) continue;
    const time = mergedTime(stx?.fieldTimestamps[field], fieldTimestamps[field], now);
    if (time === null) continue;
    values[field] = op;
    fieldTimestamps[field] = time;
  }

  if (Object.keys(values).length === 0) return { changed: false };
  return { changed: true, values: values as Partial<ResolveDeltas<T>>, stx: { fieldTimestamps } };
}

/**
 * The time to store for an edit of one field, or null when the edit loses to the stored one.
 * It is later than the stored time even when both edits carry one time: clients keep a cached description while its time is equal.
 * @param sent - Absent for a field edited on arrival; a time ahead of `now` counts as `now`.
 * @param stored - Loses when it lies ahead of `now`, which only a clock that ran fast can have written.
 */
function mergedTime(sent: number | undefined, stored: unknown, now: number): number | null {
  const time = Math.min(sent ?? now, now);
  const held = typeof stored === 'number' ? stored : 0;
  return held > now || time >= held ? Math.max(time, held + 1) : null;
}

/** Resolves a write the server makes itself: every changed scalar field counts as edited now. */
export const resolveServerFieldOps = <T extends Record<string, unknown>>(entity: StxRow, ops: T) => resolveFieldOps<T>(entity, ops);
