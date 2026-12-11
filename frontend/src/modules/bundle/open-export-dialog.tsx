// review status:unreviewed

import i18n from 'i18next';
import type { ExportDefinition } from '~/modules/bundle/types';
import { dialoger, type TriggerRef } from '~/modules/common/dialoger/use-dialoger';
import { fallbackContentRef } from '~/utils/fallback-content-ref';

export const exportDialogId = 'bundle-export';

export async function openExportDialog(definition: ExportDefinition, triggerRef: TriggerRef = fallbackContentRef) {
  const { ExportDialog } = await import('~/modules/bundle/on-demand/export-dialog');
  dialoger.getState().create(<ExportDialog definition={definition} />, {
    id: exportDialogId,
    triggerRef,
    className: 'md:max-w-lg',
    title: i18n.t('c:export.dialog_title', { name: definition.scope.name }),
  });
}
