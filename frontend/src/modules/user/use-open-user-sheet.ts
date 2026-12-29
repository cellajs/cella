// review:unreviewed

import { onlineManager } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { appConfig } from 'shared';
import { isEmbedded } from '~/lib/embedded-context';
import { keepTabSheet } from '~/modules/common/page/tab-sheet-state';
import { toastOffline } from '~/modules/common/toaster/toaster';

/** Whether a person's name, avatar or mention leads to their profile sheet. */
export const hasUserProfiles = () => appConfig.has.userProfiles;

/** Undefined when the app has no profiles, or in an embedded frame, which mounts no user sheet: the caller shows the person without a link. */
export function useOpenUserSheet() {
  const navigate = useNavigate();

  if (!hasUserProfiles() || isEmbedded) return undefined;
  return (userId: string) => {
    if (!onlineManager.isOnline()) return toastOffline('c:offline.open_profile');
    void navigate({ to: '.', replace: false, resetScroll: false, search: (prev) => ({ ...prev, userSheetId: userId }), state: keepTabSheet });
  };
}
