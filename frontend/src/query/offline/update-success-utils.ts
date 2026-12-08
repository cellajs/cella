import type { ProductEntityType } from 'shared';
import { asRecord } from 'shared/utils/as-record';
import { getYjsOwnedFields, guardYjsOwnedFields } from '~/modules/common/description/yjs-owned-fields';
import { hasMutationOfRow, isQueued } from '~/query/offline/mutation-queue';
import { queryClient } from '~/query/query-client';

/** What a settled mutation's answer brings over the cached row besides the stamps. */
export interface AnswerFields {
  mutatedKeys: string[];
  /**
   * Per mutated key, the columns the server stamps when it stores the change (a flag's actor): taken from the response
   * with it. A description brings its registered columns (`registerDescriptionColumns`).
   */
  // A description entry is never read: the registered description columns decide what a description write derives.
  derivedKeys?: Record<string, readonly string[]> & { description?: never };
  /** Keys left as cached: fields the response does not carry, such as the stubbed relations of a lite response. A remote change of one arrives with the next read of the list. */
  skipKeys?: string[];
}

/**
 * The cached row once a mutation of it settled. With no other mutation of the row queued, every field the stored row
 * carries replaces the cached one. A remote edit kept from the cache while the mutation was pending arrives that way: the
 * server arbitrated the write by its stx. A Yjs-owned field stays as cached unless the server wrote it. With another
 * mutation of the row queued, only this mutation's fields and the stamps come from the response, so that mutation's
 * optimistic values survive until it settles in turn.
 * Returns the server entity when nothing is cached.
 */
export function mergeServerResponse<T extends { id: string; entityType: ProductEntityType; stx?: unknown; updatedAt?: string | null }>(
  options: AnswerFields & { cached?: T; serverEntity: T },
): T {
  const { cached, serverEntity, mutatedKeys, derivedKeys = {}, skipKeys = [] } = options;
  if (!cached) return serverEntity;

  const serverRow = asRecord(serverEntity);
  const skipped = Object.fromEntries(skipKeys.filter((key) => key in cached).map((key) => [key, asRecord(cached)[key]]));

  // The settling mutation is running, so a queued one is another mutation of the row.
  if (!hasMutationOfRow(queryClient, serverEntity.entityType, serverEntity.id, isQueued)) {
    return { ...cached, ...guardYjsOwnedFields(serverEntity.entityType, serverEntity, cached), ...skipped };
  }

  const derivedFrom = (mutated: string) => (mutated === 'description' ? getYjsOwnedFields(serverEntity.entityType) : (derivedKeys[mutated] ?? []));
  const serverKeys = [...mutatedKeys, ...mutatedKeys.flatMap(derivedFrom)].filter((key) => !skipKeys.includes(key));
  const serverUpdates: Record<string, unknown> = Object.fromEntries(serverKeys.map((key) => [key, serverRow[key]]));

  return {
    ...cached,
    ...serverUpdates,
    stx: serverEntity.stx,
    updatedAt: serverEntity.updatedAt,
    ...('updatedBy' in serverEntity ? { updatedBy: serverRow.updatedBy } : {}),
  };
}
