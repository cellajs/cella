// review:unreviewed

import i18n from 'i18next';
import type { ExportDefinition } from '~/modules/bundle/types';
import { dialoger } from '~/modules/common/dialoger/dialoger-store';
import { lastTriggerRef, type TriggerRef } from '~/modules/common/overlay/trigger-focus';

export const exportDialogId = 'bundle-export';

export async function openExportDialog(definition: ExportDefinition, triggerRef: TriggerRef = lastTriggerRef) {
  const { ExportDialog } = await import('~/modules/bundle/on-demand/export-dialog');
  dialoger.getState().create(<ExportDialog definition={definition} />, {
    id: exportDialogId,
    triggerRef,
    className: 'md:max-w-lg',
    title: i18n.t('c:export.dialog_title', { name: definition.scope.name }),
  });
}
