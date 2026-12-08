import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { ChannelEntityType } from 'shared';
import type { ApiError } from '~/lib/api';
import type { TKey } from '~/lib/i18n-locales';
import { DeleteItems, type DeleteItemsProps } from '~/modules/common/delete-items';
import { cacheRemove, removeDetailQueriesOnceUnobserved } from '~/query/basic/cache-mutations';
import { createEntityKeys } from '~/query/basic/create-query-keys';
import { invalidateIfLastMutation } from '~/query/basic/invalidation-helpers';

type ChannelRow = { id: string; entityType: ChannelEntityType };

interface DeleteChannelsProps<TRow extends ChannelRow> extends Pick<DeleteItemsProps<TRow, TRow[]>, 'callback'> {
  /** Channels of one type, at least one. */
  channels: TRow[];
  /** Sends the delete of rows of one organization, of one tenant for organizations. */
  send: (channels: TRow[]) => Promise<unknown>;
  /** The type's label-form noun, such as `c:organization`. */
  resource: TKey;
}

/** Delete confirmation for channels of one type: they leave every list, and their details go once nothing reads them. */
export function DeleteChannels<TRow extends ChannelRow>({ channels, send, ...props }: DeleteChannelsProps<TRow>) {
  const queryClient = useQueryClient();
  const keys = createEntityKeys(channels[0].entityType);

  const mutation = useMutation<unknown, ApiError, TRow[]>({
    mutationKey: keys.delete,
    mutationFn: send,
    onSuccess: (_, rows) => {
      cacheRemove(keys.list.base, rows);
      removeDetailQueriesOnceUnobserved(
        queryClient,
        keys.detail.base,
        rows.map(({ id }) => id),
      );
    },
    onSettled: () => invalidateIfLastMutation(queryClient, keys.all, keys.list.base),
  });

  return <DeleteItems items={channels} mutation={mutation} toVariables={(rows) => rows} {...props} />;
}
