// review:unreviewed

import type { ProductEntityType } from 'shared';
import { asRecord } from 'shared/utils/as-record';
import { getYjsOwnedFields, guardYjsOwnedFields } from '~/modules/common/description/description-columns';
import { queryClient } from '~/query/query-client';
import { isQueued, rowIdsOfMutations } from '~/query/writes/mutation-queue';

/** What a settled mutation's answer brings over the cached row besides the HLC timestamps. */
export interface AnswerFields {
  mutatedKeys: string[];
  /** Per mutated key, the columns the server derives from that key, taken from the response along with it. */
  // A description entry is never read: the registered description columns decide what a description write derives.
  derivedKeys?: Record<string, readonly string[]> & { description?: never };
  /** Fields the response lacks, left as cached: a remote change to them arrives with the next list fetch. */
  skipKeys?: string[];
}

/** Another queued mutation of the row keeps its optimistic values: the answer brings only this mutation's fields. */
export function mergeAnsweredRow<T extends { id: string; entityType: ProductEntityType; stx?: unknown; updatedAt?: string | null }>(
  options: AnswerFields & { cached?: T; answered: T },
): T {
  const { cached, answered, mutatedKeys, derivedKeys = {}, skipKeys = [] } = options;
  if (!cached) return answered;

  const serverRow = asRecord(answered);
  const skipped = Object.fromEntries(skipKeys.filter((key) => key in cached).map((key) => [key, asRecord(cached)[key]]));

  // The settling mutation is running, so a queued one is another mutation of the row.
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
