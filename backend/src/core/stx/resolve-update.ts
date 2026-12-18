// review:unreviewed

import { type ArrayDelta, applyArrayDelta, isArrayDelta } from '#/core/stx/array-delta';
import { buildStx } from '#/core/stx/build-stx';
import { createServerStx } from '#/core/stx/create-server-stx';
import { filterNoOpFields, resolveFieldConflicts } from '#/core/stx/field-versions';
import { advanceClock, generateServerHLC, isAheadOfClock } from '#/core/stx/hlc';
import type { StxBase } from '#/schemas/sync-transaction-schemas';

/** A stored row of any product table, with the stx its fields were last written under. */
export type StxRow = Record<string, unknown> & { stx: StxBase };

type ResolveDeltas<T> = { [K in keyof T]: T[K] extends ArrayDelta | undefined ? string[] | Exclude<T[K], ArrayDelta> : T[K] };

interface ResolvedUpdate<T extends Record<string, unknown>> {
  changed: true;
  values: Partial<ResolveDeltas<T>>;
  acceptedFieldNames: (keyof T & string)[];
  stx: StxBase;
}

type UpdateResult<T extends Record<string, unknown>> = ResolvedUpdate<T> | { changed: false };

interface PreparedOps {
  scalarOps: Record<string, unknown>;
  deltaOps: Record<string, ArrayDelta>;
}

function prepareOps(entity: Record<string, unknown>, ops: Record<string, unknown>): PreparedOps {
  const scalarOps: Record<string, unknown> = {};
  const deltaOps: Record<string, ArrayDelta> = {};

  for (const [key, value] of Object.entries(ops)) {
    if (isArrayDelta(value)) deltaOps[key] = value;
    else scalarOps[key] = value;
  }

  return { scalarOps: filterNoOpFields(entity, scalarOps), deltaOps };
}

function resolvePreparedOps<T extends Record<string, unknown>>(entity: StxRow, prepared: PreparedOps, stx: StxBase): UpdateResult<T> {
  const acceptedFields = resolveFieldConflicts(prepared.scalarOps, stx.fieldTimestamps, entity.stx.fieldTimestamps);

  const resolvedArrays: Record<string, string[]> = {};
  for (const [key, delta] of Object.entries(prepared.deltaOps)) {
    const current = Array.isArray(entity[key]) ? entity[key] : [];
    const next = applyArrayDelta(current, delta);
    if (next.length !== current.length || next.some((id, i) => id !== current[i])) resolvedArrays[key] = next;
  }

  const acceptedFieldNames = [...Object.keys(acceptedFields), ...Object.keys(resolvedArrays)];
  if (acceptedFieldNames.length === 0) return { changed: false };

  return {
    changed: true,
    values: { ...acceptedFields, ...resolvedArrays } as Partial<ResolveDeltas<T>>,
    acceptedFieldNames: acceptedFieldNames as (keyof T & string)[],
    stx: buildStx(stx, entity, acceptedFieldNames),
  };
}

/**
 * Resolves field operations. The HLC timestamp a scalar field was edited at orders it: it loses to an edit made later, whenever it arrives.
 * A field without one, or with one this server's clock has not reached, counts as edited now.
 */
export function resolveFieldOps<T extends Record<string, unknown>>(entity: StxRow, ops: T, stx: StxBase): UpdateResult<T> {
  const prepared = prepareOps(entity, ops);
  const fieldTimestamps = { ...stx.fieldTimestamps };
  const editedNow = Object.keys(prepared.scalarOps).filter((field) => !fieldTimestamps[field] || isAheadOfClock(fieldTimestamps[field], 0));

  if (editedNow.length > 0) {
    for (const field of editedNow) {
      const storedHLC = entity.stx.fieldTimestamps[field];
      if (storedHLC) advanceClock(storedHLC);
    }
    const timestamp = generateServerHLC(stx.sourceId);
    for (const field of editedNow) fieldTimestamps[field] = timestamp;
  }

  return resolvePreparedOps<T>(entity, prepared, { ...stx, fieldTimestamps });
}

/**
 * Resolves a write the server makes itself: every changed scalar field counts as edited now.
 * @param baseStx Keeps a client's mutation and source ids for idempotency and echo recognition; a write no client asked for omits it.
 */
export const resolveServerFieldOps = <T extends Record<string, unknown>>(entity: StxRow, ops: T, baseStx: StxBase = createServerStx()) =>
  resolveFieldOps<T>(entity, ops, { ...baseStx, fieldTimestamps: {} });
