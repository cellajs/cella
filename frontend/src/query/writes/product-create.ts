// review:unreviewed

import type { QueryKey } from '@tanstack/react-query';
import type { ProductEntityType } from 'shared';
import { cacheRemove } from '~/query/lists/cache-mutations';
import { invalidateEmbeddingHosts } from '~/query/lists/embedding-hosts';
import { getEntityQueryKeys } from '~/query/lists/entity-query-registry';
import type { OrgRow, RowBase } from '~/query/lists/types';
import { writeRows } from '~/query/lists/write-rows';
import { withQueuedEdits } from '~/query/writes/product-update';

interface CreatedRows {
  stored: OrgRow[];
  /** Optimistic rows displayed until the server responded (omitted on replay after reload). */
  optimistic?: RowBase[];
  /** Cross-home org list that also receives the stored rows via `writeRows`. */
  spanningList?: QueryKey;
}

/** Rolls back optimistic created rows and invalidates embedding hosts that may reference them. */
export function removeCreatedRows(entityType: ProductEntityType, organizationId: string, optimistic: RowBase[] = []): void {
  if (optimistic.length) cacheRemove(getEntityQueryKeys(entityType).list.org(organizationId), optimistic);
  invalidateEmbeddingHosts(entityType, organizationId);
}

/** Replaces optimistic rows with server rows (reapplying queued edits) and invalidates hosts if any row was rejected. */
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
