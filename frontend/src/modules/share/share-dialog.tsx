// review:unreviewed

import i18n from 'i18next';
import type { ReactNode } from 'react';
import type { ProductEntityType } from 'shared';
import { dialoger, useDialoger } from '~/modules/common/dialoger/dialoger-store';
import { NamedText } from '~/modules/common/named-text';
import type { TriggerRef } from '~/modules/common/overlay/trigger-focus';

interface ShareDialogOptions {
  entityType: ProductEntityType;
  rowId: string;
  /** The row's name in the title. */
  name: string;
  triggerRef: TriggerRef;
  /** The type's `ShareLinkForm`, bound to its `~share` and `~unshare` mutations. */
  content: ReactNode;
}

const dialogIdPrefix = (entityType: ProductEntityType) => `share-${entityType}-`;

/** Opens the share dialog of a row. */
export const openShareDialog = ({ entityType, rowId, name, triggerRef, content }: ShareDialogOptions) =>
  dialoger.getState().create(content, {
    id: `${dialogIdPrefix(entityType)}${rowId}`,
    triggerRef,
    className: 'sm:max-w-xl',
    title: <NamedText i18nKey="c:share.title" name={name} />,
    description: i18n.t('c:share.text'),
  });

/** The row of `entityType` whose share dialog is open, which its list marks as current. */
export const useSharingRowId = (entityType: ProductEntityType) =>
  useDialoger((state) => {
    const prefix = dialogIdPrefix(entityType);
    const dialog = state.dialogs.find(({ id, open }) => open && id.startsWith(prefix));
    return dialog ? dialog.id.slice(prefix.length) : null;
  });
