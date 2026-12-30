// review:unreviewed

import type { UseMutationOptions } from '@tanstack/react-query';
import type { ProductEntityType } from 'shared';
import type { ApiError } from '~/lib/api';
import { cacheRemove } from '~/query/lists/cache-mutations';
import type { EntityKeys } from '~/query/lists/create-query-keys';
import { invalidateEmbeddingHosts } from '~/query/lists/embedding-hosts';
import { getEntityQueryKeys } from '~/query/lists/entity-query-registry';
import type { OrgRow, RowBase } from '~/query/lists/types';
import { writeRows } from '~/query/lists/write-rows';
import type { QueryOrgContext } from '~/query/types';
import { createEntityError } from '~/query/writes/entity-error';
import { invalidateIfLastMutation, syncWriteOptions } from '~/query/writes/mutation-queue';
import type { CreateVariables } from '~/query/writes/mutation-variables';
import { withQueuedEdits } from '~/query/writes/product-update';

interface ProductCreateConfig<TItem, TData> {
  keys: EntityKeys & { all: [ProductEntityType] };
  send: (variables: CreateVariables<TItem>) => Promise<TData>;
  /** The row the lists show for an item until the server responds. */
  optimisticRow: (item: TItem & QueryOrgContext) => OrgRow;
}

/** A product's create mutation for its hook and its offline-replay defaults. */
export function productCreateOptions<TItem extends object, TData extends { results: OrgRow[] }>({
  keys,
  send,
  optimisticRow,
}: ProductCreateConfig<TItem, TData>): UseMutationOptions<TData, ApiError, CreateVariables<TItem>, { optimisticRows: OrgRow[] }> {
  const [entityType] = keys.all;
  const handleError = createEntityError(entityType);

  return {
    mutationKey: keys.create,
    ...syncWriteOptions,
    mutationFn: (variables) => send(variables),
    onMutate: ({ organizationId, data }) => {
      const optimisticRows = data.map((item) => optimisticRow({ ...item, organizationId }));
      writeRows(optimisticRows);
      return { optimisticRows };
    },
    // The callbacks read `organizationId` from the variables: `onMutate` does not run on replay.
    onError: (error, { organizationId }, context) => {
      handleError('create', error);
      removeCreatedRows(entityType, organizationId, context?.optimisticRows);
    },
    onSuccess: ({ results }, { organizationId }, context) =>
      writeCreatedRows(entityType, organizationId, { stored: results, optimistic: context?.optimisticRows }),
    onSettled: (_data, error, { organizationId }) => {
      if (error) invalidateIfLastMutation(keys.all, keys.list.org(organizationId));
    },
  };
}

/** Rolls back optimistic created rows and invalidates embedding hosts that may reference them. */
export function removeCreatedRows(entityType: ProductEntityType, organizationId: string, optimistic: RowBase[] = []): void {
  if (optimistic.length) cacheRemove(getEntityQueryKeys(entityType).list.org(organizationId), optimistic);
  invalidateEmbeddingHosts(entityType, organizationId);
}

interface CreatedRows {
  stored: OrgRow[];
  /** Optimistic rows displayed until the server responded (omitted on replay after reload). */
  optimistic?: RowBase[];
}

/** Replaces optimistic rows with server rows (reapplying queued edits) and invalidates hosts if any row was rejected. */
export function writeCreatedRows(entityType: ProductEntityType, organizationId: string, { stored, optimistic = [] }: CreatedRows): void {
  const keys = getEntityQueryKeys(entityType);
  if (optimistic.length) cacheRemove(keys.list.org(organizationId), optimistic);
  writeRows(stored.map((row) => withQueuedEdits(keys.update, row)));

  const storedIds = new Set(stored.map(({ id }) => id));
  if (optimistic.some(({ id }) => !storedIds.has(id))) invalidateEmbeddingHosts(entityType, organizationId);
}
