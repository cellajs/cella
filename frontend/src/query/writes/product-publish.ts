// review:unreviewed

import type { UseMutationOptions } from '@tanstack/react-query';
import type { ProductEntityType } from 'shared';
import type { ApiError } from '~/lib/api';
import type { ProductRow } from '~/query/lists/types';
import type { QueryOrgContext } from '~/query/types';
import { createEntityError } from '~/query/writes/entity-error';
import { syncWriteOptions } from '~/query/writes/mutation-queue';
import { writeReturnedRow } from '~/query/writes/product-update';

type PublishVariables = QueryOrgContext & { id: string };

interface ProductPublishConfig<TRow> {
  keys: { all: [ProductEntityType]; publish: [ProductEntityType, 'publish'] };
  send: (variables: PublishVariables) => Promise<TRow>;
}

/** @public Publishes a draft after its queued create and edits, for its hook and its offline-replay defaults; the row changes once the server responds. */
export function productPublishOptions<TRow extends ProductRow>({
  keys,
  send,
}: ProductPublishConfig<TRow>): UseMutationOptions<TRow, ApiError, PublishVariables> {
  const [entityType] = keys.all;
  const handleError = createEntityError(entityType);

  return {
    mutationKey: keys.publish,
    ...syncWriteOptions,
    mutationFn: (variables) => send(variables),
    onError: (error) => handleError('update', error),
    onSuccess: (published) => writeReturnedRow(published),
  };
}
