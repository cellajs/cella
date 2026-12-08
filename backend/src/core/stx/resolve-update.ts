import type { ProductEntityType } from 'shared';
import { normalizeOps } from 'shared/schema-evolution';
import { type ArrayDelta, applyArrayDelta, isArrayDelta } from '#/core/stx/array-delta';
import { buildStx } from '#/core/stx/build-stx';
import { createServerStx } from '#/core/stx/create-server-stx';
import { filterNoOpFields, resolveFieldConflicts } from '#/core/stx/field-versions';
import { advanceClock, generateServerHLC } from '#/core/stx/hlc';
import type { StxBase } from '#/schemas/sync-transaction-schemas';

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

function resolvePreparedOps<T extends Record<string, unknown>>(
  entity: Record<string, unknown> & { stx: StxBase },
  prepared: PreparedOps,
  stx: StxBase,
): UpdateResult<T> {
  const acceptedFields = resolveFieldConflicts(prepared.scalarOps, stx.fieldTimestamps, entity.stx.fieldTimestamps);

  // A delta whose result equals the stored array changes nothing.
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
 * Lens normalization, no-op filtering, HLC conflicts and AWSet deltas. Keys and expand-window twins are
 * canonicalized before conflict logic; returns unchanged when no operation survives.
 *
 * An online write is ordered by server arrival: its client timestamps are replaced by one server HLC, so an edit
 * from a device whose clock is behind the stored value is never discarded. Only a replayed offline write
 * (`stx.replayed`) keeps its client timestamps, the intent time that lets it lose to a later edit.
 */
export function resolveUpdateOps<T extends Record<string, unknown>>(
  entityType: ProductEntityType,
  entity: Record<string, unknown> & { stx: StxBase },
  rawOps: T,
  rawStx: StxBase,
): UpdateResult<T> {
  const { ops, stx } = normalizeOps(entityType, rawOps, rawStx);
  return resolveNormalizedUpdateOps<T>(entity, ops, stx);
}

/** {@link resolveUpdateOps} of ops and stx that `normalizeOps` already put in the current shape: it normalizes them once. */
export function resolveNormalizedUpdateOps<T extends Record<string, unknown>>(
  entity: Record<string, unknown> & { stx: StxBase },
  ops: Record<string, unknown>,
  stx: StxBase,
): UpdateResult<T> {
  return stx.replayed ? resolvePreparedOps<T>(entity, prepareOps(entity, ops), stx) : resolveWithServerClock<T>(entity, ops, stx);
}

/**
 * Resolve an update after assigning one causally-new server HLC to all changed scalar fields. `baseStx`
 * keeps a client's mutation and source ids for idempotency and echo recognition; server-origin writes omit it.
 */
export function resolveServerUpdateOps<T extends Record<string, unknown>>(
  entityType: ProductEntityType,
  entity: Record<string, unknown> & { stx: StxBase },
  rawOps: T,
  baseStx: StxBase = createServerStx(),
): UpdateResult<T> {
  const { ops, stx } = normalizeOps(entityType, rawOps, baseStx);
  return resolveWithServerClock<T>(entity, ops, stx);
}

function resolveWithServerClock<T extends Record<string, unknown>>(
  entity: Record<string, unknown> & { stx: StxBase },
  ops: Record<string, unknown>,
  stx: StxBase,
): UpdateResult<T> {
  const prepared = prepareOps(entity, ops);
  const scalarFieldNames = Object.keys(prepared.scalarOps);

  for (const field of scalarFieldNames) {
    const storedHLC = entity.stx.fieldTimestamps[field];
    if (storedHLC) advanceClock(storedHLC);
  }

  const serverStx = { ...stx };
  if (scalarFieldNames.length > 0) {
    const timestamp = generateServerHLC(stx.sourceId);
    serverStx.fieldTimestamps = Object.fromEntries(scalarFieldNames.map((field) => [field, timestamp]));
  }

  return resolvePreparedOps<T>(entity, prepared, serverStx);
}
