import type { QueryKey } from '@tanstack/react-query';
import type { ProductEntityType } from 'shared';
import { writeRows } from '~/query/basic/apply-entity-to-lists';
import { cacheRemove } from '~/query/basic/cache-mutations';
import { getEntityQueryKeys } from '~/query/basic/entity-query-registry';
import type { ItemData, OrgRoutableItemData } from '~/query/basic/types';
import { withQueuedEdits } from '~/query/offline/product-update';
import { invalidateEmbeddingHosts } from '~/query/realtime/propagation';

interface CreatedRows {
  stored: OrgRoutableItemData[];
  /** The rows the create showed until the server answered; none on a replay, whose `onMutate` ran before a reload. */
  optimistic?: ItemData[];
  /** The organization's list across homes, which a stored row enters besides its home list (`writeRows`). */
  spanningList?: QueryKey;
}

/** A failed create's rollback: its optimistic rows leave the organization's lists, and the hosts that may name them read again. */
export function removeCreatedRows(entityType: ProductEntityType, organizationId: string, optimistic: ItemData[] = []): void {
  if (optimistic.length) cacheRemove(getEntityQueryKeys(entityType).list.org(organizationId), optimistic);
  invalidateEmbeddingHosts(entityType, organizationId);
}

/**
 * A create's answer in the cache: its optimistic rows leave, and the stored rows enter with the edits queued behind the
 * create written back (`withQueuedEdits`). An optimistic row the answer lacks was refused, and the hosts read again.
 */
export function writeCreatedRows(
  entityType: ProductEntityType,
  organizationId: string,
  { stored, optimistic = [], spanningList }: CreatedRows,
): void {
  const keys = getEntityQueryKeys(entityType);
  if (optimistic.length) cacheRemove(keys.list.org(organizationId), optimistic);
  writeRows(
    stored.map((row) => withQueuedEdits(keys.update, row)),
    spanningList,
  );

  const storedIds = new Set(stored.map(({ id }) => id));
  if (optimistic.some(({ id }) => !storedIds.has(id))) invalidateEmbeddingHosts(entityType, organizationId);
}
