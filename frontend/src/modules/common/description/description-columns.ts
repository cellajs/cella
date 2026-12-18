// review:unreviewed

import type { ProductEntityType } from 'shared';
import { stxSchema } from 'shared/sync/stx';
import { asRecord } from 'shared/utils/as-record';

interface DescriptionColumns {
  /** The columns derived from the description, server-computed ones included. */
  columns: readonly string[];
  /** Derives the columns the update operation stores; pure and synchronous, run on each collaborative patch and optimistic update. */
  derive?: (description: string) => Record<string, unknown>;
}

const descriptionColumns = new Map<string, DescriptionColumns>();

/** Call at module load, in the entity's `query.ts`; `derive` passes what the relay's write stores. */
export function registerDescriptionColumns(entityType: ProductEntityType, registration: DescriptionColumns): void {
  descriptionColumns.set(entityType, registration);
}

/** @public Takes a plain string: rows name their type at runtime. */
export const getYjsOwnedFields = (entityType: string): string[] => ['description', ...(descriptionColumns.get(entityType)?.columns ?? [])];

/** Catches a throwing derivation: a commit never fails on a derivation's error. */
export function deriveDescriptionFields(entityType: ProductEntityType, description: string): Record<string, unknown> {
  const derive = descriptionColumns.get(entityType)?.derive;
  if (!derive) return {};
  try {
    return derive(description);
  } catch (error) {
    console.error('[description derivation]', entityType, error);
    return {};
  }
}

/** Undefined for a row without a readable `stx`. */
const fieldTimestampsOf = (row: object) => stxSchema.safeParse(asRecord(row).stx).data?.fieldTimestamps;

/** Falls back to the description's HLC timestamp, which derived columns follow. */
const yjsFieldTimestamp = (timestamps: Record<string, string> | undefined, field: string) => timestamps?.[field] ?? timestamps?.description;

/** In a row with `stx`, a field without an HLC timestamp is unwritten since the create. */
function hasStx(row: object): boolean {
  const { stx } = asRecord(row);
  return typeof stx === 'object' && stx !== null;
}

/**
 * Keeps a Yjs-owned field's cached value while its HLC timestamp is unchanged: a read lagging the relay cannot undo a patch.
 * A server backfill that gives no field an HLC timestamp reaches clients through a `clientCacheVersion` bump.
 */
export function guardYjsOwnedFields<T extends object>(entityType: string, incoming: T, cached: object | undefined): T {
  if (!cached) return incoming;
  const guarded = { ...incoming };
  const bothCarryStx = hasStx(incoming) && hasStx(cached);
  const incomingTimestamps = fieldTimestampsOf(incoming);
  const cachedTimestamps = fieldTimestampsOf(cached);
  for (const field of getYjsOwnedFields(entityType)) {
    const timestamp = yjsFieldTimestamp(incomingTimestamps, field);
    const unwritten = timestamp === yjsFieldTimestamp(cachedTimestamps, field) && (timestamp !== undefined || bothCarryStx);
    if (unwritten && field in cached) asRecord(guarded)[field] = asRecord(cached)[field];
  }
  return guarded;
}
