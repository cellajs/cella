// review:unreviewed

import { onlineManager } from '@tanstack/react-query';
import i18n from 'i18next';
import { dialoger } from '~/modules/common/dialoger/dialoger-store';
import type { TriggerRef } from '~/modules/common/overlay/trigger-focus';
import { toastOffline } from '~/modules/common/toaster/toaster';
import { AppSearch } from '~/modules/navigation/app-search';

export function openAppSearch(triggerRef: TriggerRef) {
  if (!onlineManager.isOnline()) return toastOffline('c:offline.app_search');

  return dialoger.getState().create(<AppSearch />, {
    id: 'search',
    triggerRef,
    title: i18n.t('c:search'),
    className: 'sm:max-w-2xl',
    layout: 'search',
  });
}
