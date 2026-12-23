// review:unreviewed

import type { ProductEntityType } from 'shared';
import { asRecord } from 'shared/utils/as-record';
import { getYjsOwnedFields, guardYjsOwnedFields } from '~/modules/common/description/description-columns';
import { queryClient } from '~/query/query-client';
import { isQueued, rowIdsOfMutations } from '~/query/writes/mutation-queue';

/** Field metadata controlling how a settled mutation response merges onto a cached row. */
export interface ReturnedRowOptions {
  mutatedKeys: string[];
  /** Server-derived columns to copy alongside each mutated key (description columns are read from the registry). */
  derivedKeys?: Record<string, readonly string[]> & { description?: never };
  /** Response-omitted fields preserved from the cached row until the next list fetch. */
  skipKeys?: string[];
}

/** Merges a mutation response onto `cached`, restricting to this mutation's fields when another mutation is queued for the same row. */
export function mergeReturnedRow<T extends { id: string; entityType: ProductEntityType; stx?: unknown; updatedAt?: string | null }>(
  options: ReturnedRowOptions & { cached?: T; answered: T },
): T {
  const { cached, answered, mutatedKeys, derivedKeys = {}, skipKeys = [] } = options;
  if (!cached) return answered;

  const serverRow = asRecord(answered);
  const skipped = Object.fromEntries(skipKeys.filter((key) => key in cached).map((key) => [key, asRecord(cached)[key]]));

  // Any queued mutation on this row belongs to a later write while this one is settling.
  if (!rowIdsOfMutations(queryClient, answered.entityType, { predicate: isQueued }).has(answered.id)) {
    return { ...cached, ...guardYjsOwnedFields(answered.entityType, answered, cached), ...skipped };
  }

  const derivedFrom = (mutated: string) => (mutated === 'description' ? getYjsOwnedFields(answered.entityType) : (derivedKeys[mutated] ?? []));
  const serverKeys = [...mutatedKeys, ...mutatedKeys.flatMap(derivedFrom)].filter((key) => !skipKeys.includes(key));
  const serverUpdates: Record<string, unknown> = Object.fromEntries(serverKeys.map((key) => [key, serverRow[key]]));

  return {
    ...cached,
    ...serverUpdates,
    stx: answered.stx,
    updatedAt: answered.updatedAt,
    ...('updatedBy' in answered ? { updatedBy: serverRow.updatedBy } : {}),
  };
}
