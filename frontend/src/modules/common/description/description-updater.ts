import type { ProductEntityType } from 'shared';
import { deriveDescriptionFields } from '~/modules/common/description/description-derivation';
import { cacheUpdate, writeKeepingMark } from '~/query/basic/cache-mutations';
import { getEntityQueryKeys } from '~/query/basic/entity-query-registry';
import { findInCache } from '~/query/basic/find-in-list-cache';
import type { ItemData } from '~/query/basic/types';
import { queryClient } from '~/query/query-client';

type DescribedEntity = { id: string; organizationId: string; description: string | null };

/** The update mutation's `mutate`: the editor awaits no save, and a failed save reports itself. */
type DescriptionMutation = (ops: { description: string }) => unknown;

/** Views render the query cache, not the Y.Doc: this patch shows the edit until the relay's row arrives over SSE. */
export function patchCollaborativeDescription(
  entityType: ProductEntityType,
  entity: DescribedEntity,
  description: string,
  extra: Record<string, unknown> = {},
): void {
  const keys = getEntityQueryKeys(entityType);
  const patch = { description, ...deriveDescriptionFields(entityType, description), ...extra, updatedAt: new Date().toISOString() };
  writeKeepingMark<ItemData>(queryClient, keys.detail.byId(entity.id), (old) => old && { ...old, ...patch });
  const cached = findInCache<ItemData>(entityType, entity.id);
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

/** `updateData` for `CollaborativeBlockNote`; an editor with derived fields or debounce composes the halves itself. */
export function createDescriptionUpdater(entityType: ProductEntityType, entity: DescribedEntity, update: DescriptionMutation) {
  return (description: string, collaborative: boolean) =>
    collaborative
      ? patchCollaborativeDescription(entityType, entity, description)
      : persistStandaloneDescription(entityType, entity, description, update);
}
