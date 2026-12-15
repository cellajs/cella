// review:unreviewed

import i18n from 'i18next';
import { dialoger } from '~/modules/common/dialoger/dialoger-store';
import type { TriggerRef } from '~/modules/common/overlay/trigger-focus';
import { DocsSearch, docsSearchDialogId } from '~/modules/docs/search/docs-search';

/** Fallback focus target when opened via hotkey (no triggering button). */
const hotkeyTriggerRef: TriggerRef = { current: null };

export const openDocsSearch = (triggerRef: TriggerRef = hotkeyTriggerRef) =>
  dialoger.getState().create(<DocsSearch />, {
    id: docsSearchDialogId,
    triggerRef,
    title: i18n.t('c:search'),
    className: 'sm:max-w-3xl',
    layout: 'search',
  });

export function toggleDocsSearch() {
  if (dialoger.getState().get(docsSearchDialogId)) dialoger.getState().remove(docsSearchDialogId);
  else openDocsSearch();
}
