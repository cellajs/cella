// review:unreviewed

import i18n from 'i18next';
import { dialoger } from '~/modules/common/dialoger/dialoger-store';
import type { TriggerRef } from '~/modules/common/overlay/trigger-focus';
import { AppSearch } from '~/modules/navigation/app-search';

export function openAppSearch(triggerRef: TriggerRef) {
  return dialoger.getState().create(<AppSearch />, {
    id: 'search',
    triggerRef,
    title: i18n.t('c:search'),
    className: 'sm:max-w-2xl',
    layout: 'search',
  });
}
