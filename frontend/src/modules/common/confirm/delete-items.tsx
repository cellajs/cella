// review:unreviewed

import type { TKey } from '~/lib/i18n-locales';
import { DeleteForm } from '~/modules/common/confirm/delete-form';
import { useOverlayClose } from '~/modules/common/overlay/overlay-close';

export interface DeleteItemsProps<TItem, TVariables> {
  items: TItem[];
  /** Created inside the dropdowner or dialog content that renders this form; it toasts its own result. */
  mutation: { mutate: (variables: TVariables, options?: { onSuccess: () => void }) => void; isPending: boolean };
  toVariables: (items: TItem[]) => TVariables;
  /** After the delete succeeds while the confirm is still open, or right after `mutate` when `optimistic`. */
  onDeleted?: () => void;
  /** Names the act. */
  resource?: TKey;
  /** Interpolated with `resource`, e.g. `c:remove_resource`. */
  label?: TKey;
  /** For a delete that queues offline: finishes right after `mutate` and allows the press offline. */
  optimistic?: boolean;
}

export function DeleteItems<TItem, TVariables>(props: DeleteItemsProps<TItem, TVariables>) {
  const { items, onDeleted, mutation, resource, label } = props;
  const overlay = useOverlayClose();

  const handleDelete = () => {
    const succeed = () => {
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
