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
  options: ReturnedRowOptions & { cached?: T; returned: T },
): T {
  const { cached, returned, mutatedKeys, derivedKeys = {}, skipKeys = [] } = options;
  if (!cached) return returned;

  const serverRow = asRecord(returned);
  const skipped = Object.fromEntries(skipKeys.filter((key) => key in cached).map((key) => [key, asRecord(cached)[key]]));

  // Any queued mutation on this row belongs to a later write while this one is settling.
  if (!rowIdsOfMutations(queryClient, returned.entityType, { predicate: isQueued }).has(returned.id)) {
    return { ...cached, ...guardYjsOwnedFields(returned.entityType, returned, cached), ...skipped };
  }

  const derivedFrom = (mutated: string) => (mutated === 'description' ? getYjsOwnedFields(returned.entityType) : (derivedKeys[mutated] ?? []));
  const serverKeys = [...mutatedKeys, ...mutatedKeys.flatMap(derivedFrom)].filter((key) => !skipKeys.includes(key));
  const serverUpdates: Record<string, unknown> = Object.fromEntries(serverKeys.map((key) => [key, serverRow[key]]));

  return {
    ...cached,
    ...serverUpdates,
    stx: returned.stx,
    updatedAt: returned.updatedAt,
    ...('updatedBy' in returned ? { updatedBy: serverRow.updatedBy } : {}),
  };
}
