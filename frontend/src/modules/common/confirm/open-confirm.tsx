// review:unreviewed

import i18n from 'i18next';
import type { ReactNode } from 'react';
import type { TKey } from '~/lib/i18n-locales';
import { ConfirmForm } from '~/modules/common/confirm/confirm-form';
import { DeleteForm } from '~/modules/common/confirm/delete-form';
import { PopConfirm } from '~/modules/common/confirm/popconfirm';
import { dialoger } from '~/modules/common/dialoger/dialoger-store';
import { type DropdownData, dropdowner } from '~/modules/common/dropdowner/dropdowner-store';
import type { IconComponent } from '~/modules/common/icons/types';
import { NamedText } from '~/modules/common/named-text';
import type { TriggerRef } from '~/modules/common/overlay/trigger-focus';

interface Act {
  /** Runs after the confirmation closes. */
  onConfirm: () => void;
  cancelLabel?: TKey;
  allowOffline?: boolean;
}

interface DeleteAct extends Act {
  /** E.g. `c:connection`: the act reads "Delete connection". */
  resource: TKey;
}

interface LabelledAct extends Act {
  label: TKey;
  variant?: 'default' | 'destructive';
  icon?: IconComponent;
}

/** A form whose action needs hooks; it closes the confirmation itself. */
interface ContentConfirm {
  content: ReactNode;
}

type ConfirmOptions = {
  id: string;
  title: ReactNode;
  align?: DropdownData['align'];
} & (ContentConfirm | DeleteAct | LabelledAct);

function actForm(act: DeleteAct | LabelledAct, close: () => void) {
  const cancelLabel = act.cancelLabel && i18n.t(act.cancelLabel);
  const confirm = () => {
    close();
    act.onConfirm();
  };
  if ('resource' in act) {
    return <DeleteForm resource={act.resource} cancelLabel={cancelLabel} onConfirm={confirm} allowOffline={act.allowOffline} />;
  }
  return (
    <ConfirmForm
      label={i18n.t(act.label)}
      cancelLabel={cancelLabel}
      onConfirm={confirm}
      allowOffline={act.allowOffline}
      variant={act.variant}
      icon={act.icon}
    />
  );
}

/** Opens a confirmation on `trigger`, a button that has no menu of its own. */
export function openConfirm(trigger: HTMLElement, options: ConfirmOptions) {
  const { create, remove } = dropdowner.getState();
  const content = 'content' in options ? options.content : actForm(options, () => remove(options.id));

  create(<PopConfirm title={options.title}>{content}</PopConfirm>, {
    id: options.id,
    triggerRef: { current: trigger },
    align: options.align ?? 'end',
    kind: 'menu',
    popupClassName: 'min-w-(--anchor-width)',
  });
}

interface DeleteDialogOptions {
  id: string;
  triggerRef: TriggerRef;
  title?: ReactNode;
  description?: ReactNode;
  resource: TKey;
  count: number;
  content: ReactNode;
}

/** From a selection bar, the dialog docks in the bar's place. */
export function openDeleteDialog({ id, triggerRef, title, description, resource, count, content }: DeleteDialogOptions) {
  const resourceName = i18n.t(resource, { count });
  const isDocked = !!triggerRef.current?.closest('[data-selection-bar]');
  dialoger.getState().create(content, {
    id,
    triggerRef,
    layout: isDocked ? 'dock' : undefined,
    className: isDocked ? 'sm:max-w-md' : 'sm:max-w-xl',
    title: title ?? i18n.t('c:delete_resource', { resource: resourceName }),
    description: description ?? <NamedText i18nKey="c:confirm.delete_resource_counted" values={{ count, resource: resourceName }} />,
  });
}
