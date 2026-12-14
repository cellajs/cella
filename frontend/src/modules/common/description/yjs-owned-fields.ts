// review:unreviewed

import type { ProductEntityType } from 'shared';
import { stxSchema } from 'shared/sync/stx';
import { asRecord } from 'shared/utils/as-record';

/** Per entity type, the columns derived from the description, server-computed ones included. */
const descriptionColumns = new Map<string, readonly string[]>();

/** Call at module load, in the entity's `query.ts`. */
export function registerDescriptionColumns(entityType: ProductEntityType, columns: readonly string[]): void {
  descriptionColumns.set(entityType, columns);
}

/** @public Takes a plain string: rows name their type at runtime. */
export const getYjsOwnedFields = (entityType: string): string[] => ['description', ...(descriptionColumns.get(entityType) ?? [])];

/** Undefined for a row without a readable `stx`. */
const fieldStampsOf = (row: object) => stxSchema.safeParse(asRecord(row).stx).data?.fieldTimestamps;

/** Falls back to the description's stamp, which derived columns follow. */
const yjsFieldStamp = (stamps: Record<string, string> | undefined, field: string) => stamps?.[field] ?? stamps?.description;

/** In a row with `stx`, a field without a stamp is unwritten since the create. */
function hasStx(row: object): boolean {
  const { stx } = asRecord(row);
  return typeof stx === 'object' && stx !== null;
}

/**
 * Keeps a Yjs-owned field's cached value while its stamp is unchanged: a read lagging the relay cannot undo a patch.
 * A server backfill that stamps no field reaches clients through a `clientCacheVersion` bump.
 */
export function guardYjsOwnedFields<T extends object>(entityType: string, incoming: T, cached: object | undefined): T {
  if (!cached) return incoming;
  const guarded = { ...incoming };
  const bothCarryStx = hasStx(incoming) && hasStx(cached);
  const incomingStamps = fieldStampsOf(incoming);
  const cachedStamps = fieldStampsOf(cached);
  for (const field of getYjsOwnedFields(entityType)) {
    const stamp = yjsFieldStamp(incomingStamps, field);
    const unwritten = stamp === yjsFieldStamp(cachedStamps, field) && (stamp !== undefined || bothCarryStx);
    if (unwritten && field in cached) asRecord(guarded)[field] = asRecord(cached)[field];
  }
  return guarded;
}
