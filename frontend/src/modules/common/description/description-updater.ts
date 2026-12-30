// review:unreviewed

import type { ProductEntityType } from 'shared';
import { deriveDescriptionFields } from '~/modules/common/description/description-columns';
import { cacheUpdate, writeKeepingInvalidated } from '~/query/lists/cache-mutations';
import { getEntityQueryKeys } from '~/query/lists/entity-query-registry';
import { findInCache } from '~/query/lists/find-in-list-cache';
import type { RowBase } from '~/query/lists/types';

interface DescribedEntity {
  id: string;
  organizationId: string;
  description: string;
}

/** The update mutation's `mutate`: the editor awaits no save, and a failed save reports itself. */
type DescriptionMutation = (ops: { description: string }) => unknown;

/** Called from `CollaborativeBlockNote`'s `onCommit`; an editor with derived fields or debounce composes the halves itself. */
export function saveDescription(
  entityType: ProductEntityType,
  entity: DescribedEntity,
  description: string,
  collaborative: boolean,
  update: DescriptionMutation,
): Promise<void> | void {
  if (collaborative) return patchCollaborativeDescription(entityType, entity, description);
  return persistStandaloneDescription(entityType, entity, description, update);
}

/** Views render the query cache, not the Y.Doc: this patch shows the edit until the relay's row arrives over SSE. */
export function patchCollaborativeDescription(
  entityType: ProductEntityType,
  entity: Pick<DescribedEntity, 'id' | 'organizationId'>,
  description: string,
): void {
  const keys = getEntityQueryKeys(entityType);
  const patch = { description, ...deriveDescriptionFields(entityType, description), updatedAt: new Date().toISOString() };
  writeKeepingInvalidated<RowBase>(keys.detail.byId(entity.id), (old) => old && { ...old, ...patch });
  const cached = findInCache<RowBase>(entityType, entity.id);
  if (cached) cacheUpdate(keys.list.org(entity.organizationId), [{ ...cached, ...patch }]);
}

/**
 * @public Skips a row deleted meanwhile: an unmount flush would resurrect it.
 * With Yjs on, an editor never writes a description through REST.
 */
export async function persistStandaloneDescription(
  entityType: ProductEntityType,
  entity: DescribedEntity,
  description: string,
  update: DescriptionMutation,
): Promise<void> {
  if (description === entity.description) return;
  if (!findInCache(entityType, entity.id)) return;
  await update({ description });
}
