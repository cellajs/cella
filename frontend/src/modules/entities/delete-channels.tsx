import { useMutation } from '@tanstack/react-query';
import type { ChannelEntityType } from 'shared';
import type { ApiError } from '~/lib/api';
import type { TKey } from '~/lib/i18n-locales';
import { DeleteItems, type DeleteItemsProps } from '~/modules/common/delete-items';
import { cacheRemove, removeDetailQueriesOnceUnobserved } from '~/query/lists/cache-mutations';
import { createEntityKeys } from '~/query/lists/create-query-keys';
import { invalidateIfLastMutation } from '~/query/writes/mutation-queue';

type ChannelRow = { id: string; entityType: ChannelEntityType };

interface DeleteChannelsProps<TRow extends ChannelRow> extends Pick<DeleteItemsProps<TRow, TRow[]>, 'callback'> {
  /** Channels of one type, at least one. */
  channels: TRow[];
  /** Deletes rows that share one organization, or one tenant when they are organizations. */
  send: (channels: TRow[]) => Promise<unknown>;
  /** The type's label-form noun. */
  resource: TKey;
}

export function DeleteChannels<TRow extends ChannelRow>({ channels, send, ...props }: DeleteChannelsProps<TRow>) {
  const keys = createEntityKeys(channels[0].entityType);

  const mutation = useMutation<unknown, ApiError, TRow[]>({
    mutationKey: keys.delete,
    mutationFn: send,
    onSuccess: (_, rows) => {
      cacheRemove(keys.list.base, rows);
      removeDetailQueriesOnceUnobserved(
        keys.detail.base,
        rows.map(({ id }) => id),
      );
    },
    onSettled: () => invalidateIfLastMutation(keys.all, keys.list.base),
  });

  return <DeleteItems items={channels} mutation={mutation} toVariables={(rows) => rows} {...props} />;
}
