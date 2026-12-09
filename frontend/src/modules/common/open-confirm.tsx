import i18n from 'i18next';
import type { ReactNode } from 'react';
import type { TKey } from '~/lib/i18n-locales';
import { ConfirmForm } from '~/modules/common/confirm-form';
import { DeleteForm } from '~/modules/common/delete-form';
import { dialoger, type TriggerRef } from '~/modules/common/dialoger/use-dialoger';
import { type DropdownData, dropdowner } from '~/modules/common/dropdowner/use-dropdowner';
import type { IconComponent } from '~/modules/common/icons/types';
import { NamedText } from '~/modules/common/named-text';
import { PopConfirm } from '~/modules/common/popconfirm';

type ConfirmAct = {
  /** Runs after the confirmation closes. */
  onConfirm: () => void;
  cancelLabel?: TKey;
  allowOffline?: boolean;
} & (
  | {
      /** E.g. `c:connection`: the act reads "Delete connection". */
      resource: TKey;
    }
  | {
      label: TKey;
      /** A confirm that deletes, removes or discards something is `destructive`. */
      variant?: 'default' | 'destructive';
      icon?: IconComponent;
    }
);

type ConfirmOptions = {
  /** Names the confirmation; pressing its trigger again closes it. */
  id: string;
  title: ReactNode;
  align?: DropdownData['align'];
} & (
  | {
      /** A form whose action needs hooks; it closes the confirmation itself. */
      content: ReactNode;
    }
  | ConfirmAct
);

function actForm(act: ConfirmAct, close: () => void) {
  const { onConfirm, cancelLabel, allowOffline } = act;
  const confirm = () => {
    close();
    onConfirm();
  };
  if ('resource' in act) {
    return <DeleteForm resource={act.resource} cancelLabel={cancelLabel} allowOffline={allowOffline} pending={false} onDelete={confirm} />;
  }
  return (
    <ConfirmForm
      label={i18n.t(act.label)}
      variant={act.variant}
      icon={act.icon}
      cancelLabel={cancelLabel}
      allowOffline={allowOffline}
      pending={false}
      onConfirm={confirm}
    />
  );
}

/** Opens a confirmation on `trigger`, a button that has no menu of its own. */
export function openConfirm(trigger: HTMLElement, options: ConfirmOptions) {
  const { create, remove } = dropdowner.getState();
  const content = 'content' in options ? options.content : actForm(options, remove);

  create(<PopConfirm title={options.title}>{content}</PopConfirm>, {
    id: options.id,
    triggerId: options.id,
    triggerRef: { current: trigger },
    align: options.align ?? 'end',
    kind: 'menu',
    popupClassName: 'min-w-(--anchor-width)',
  });
}

interface DeleteDialogOptions {
  id: string;
  triggerRef: TriggerRef;
  /** E.g. `c:project`; the title and question count it. */
  resource: TKey;
  count: number;
  /** A `Delete*` form; it closes the dialog itself. */
  content: ReactNode;
  /** Replaces "Delete 3 projects". */
  title?: ReactNode;
  /** Replaces the counted question. */
  description?: ReactNode;
}

/** From a selection bar, the dialog docks in the bar's place. */
export function openDeleteDialog({ id, triggerRef, resource, count, content, title, description }: DeleteDialogOptions) {
  const resourceName = i18n.t(resource, { count });
  const dock = triggerRef.current?.closest('[data-selection-bar]') ? 'bottom' : undefined;
  dialoger.getState().create(content, {
    id,
    triggerRef,
    dock,
    className: dock ? 'max-w-md' : 'max-w-xl',
    title: title ?? i18n.t('c:delete_resource', { resource: resourceName }),
    description: description ?? <NamedText i18nKey="c:confirm.delete_resource_counted" values={{ count, resource: resourceName }} />,
  });
}
