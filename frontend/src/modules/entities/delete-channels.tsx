// review:unreviewed

import { useMutation } from '@tanstack/react-query';
import type { ChannelEntityType } from 'shared';
import type { ApiError } from '~/lib/api';
import { DeleteItems, type DeleteItemsProps } from '~/modules/common/confirm/delete-items';
import { toastDeleteResult } from '~/modules/common/toaster/toaster';
import { cacheRemove, removeDetailQueriesOnceUnobserved } from '~/query/lists/cache-mutations';
import { createEntityKeys } from '~/query/lists/create-query-keys';
import { invalidateIfLastMutation } from '~/query/writes/mutation-queue';

interface DeletableChannel {
  id: string;
  entityType: ChannelEntityType;
}

// An answer without `refusedIds` refused none
const refusedCountOf = (answer: unknown) =>
  answer && typeof answer === 'object' && 'refusedIds' in answer && Array.isArray(answer.refusedIds) ? answer.refusedIds.length : 0;

interface DeleteChannelsProps<TRow extends DeletableChannel> extends Pick<DeleteItemsProps<TRow, TRow[]>, 'onDeleted'> {
  /** Channels of one type, at least one. */
  channels: TRow[];
  /** Deletes rows that share one organization, or one tenant when they are organizations. */
  send: (channels: TRow[]) => Promise<unknown>;
}

export function DeleteChannels<TRow extends DeletableChannel>({ channels, send, ...props }: DeleteChannelsProps<TRow>) {
  const keys = createEntityKeys(channels[0].entityType);
  const resource = `c:${channels[0].entityType}` as const;

  const mutation = useMutation<unknown, ApiError, TRow[]>({
    mutationKey: keys.delete,
    mutationFn: send,
    onSuccess: (answer, rows) => {
      cacheRemove(keys.list.base, rows);
      removeDetailQueriesOnceUnobserved(
        keys.detail.base,
        rows.map(({ id }) => id),
      );
      toastDeleteResult(resource, rows.length, refusedCountOf(answer));
    },
    onSettled: () => invalidateIfLastMutation(keys.all, keys.list.base),
  });

  return <DeleteItems items={channels} mutation={mutation} toVariables={(rows) => rows} resource={resource} {...props} />;
}
