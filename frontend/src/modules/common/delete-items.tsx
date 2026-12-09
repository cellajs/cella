import { useTranslation } from 'react-i18next';
import type { TKey } from '~/lib/i18n-locales';
import { DeleteForm } from '~/modules/common/delete-form';
import { useOverlayClose } from '~/modules/common/overlay-close';
import { toaster } from '~/modules/common/toaster/toaster';

export interface DeleteItemsProps<TItem, TVariables> {
  items: TItem[];
  /** Created inside the dropdowner or dialog content that renders this form. */
  mutation: { mutate: (variables: TVariables, options?: { onSuccess: () => void }) => void; isPending: boolean };
  toVariables: (items: TItem[]) => TVariables;
  /** After the delete succeeds, or right after `mutate` when `optimistic`. */
  onDeleted?: () => void;
  /** Names the act and, unless `optimistic`, the success toast. */
  resource?: TKey;
  /** Interpolated with `resource`, e.g. `c:remove_resource`. */
  label?: TKey;
  /** For a delete that queues offline: finishes right after `mutate` and allows the press offline. */
  optimistic?: boolean;
}

export function DeleteItems<TItem, TVariables>(props: DeleteItemsProps<TItem, TVariables>) {
  const { items, onDeleted, mutation, resource, label } = props;
  const { t } = useTranslation();
  const overlay = useOverlayClose();

  const handleDelete = () => {
    const succeed = () => {
      if (resource && !props.optimistic) {
        const count = items.length;
        toaster.success(
          count === 1
            ? t('c:success.delete_resource', { resource: t(resource) })
            : t('c:success.delete_resource_counted', { count, resource: t(resource, { count }) }),
        );
      }
      overlay?.close();
      onDeleted?.();
    };
    mutation.mutate(props.toVariables(items), props.optimistic ? undefined : { onSuccess: succeed });
    if (props.optimistic) succeed();
  };

  return (
    <DeleteForm {...{ resource, label }} count={items.length} allowOffline={props.optimistic} onDelete={handleDelete} pending={mutation.isPending} />
  );
}
