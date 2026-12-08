import { onlineManager } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { appConfig } from 'shared';
import { toastOffline } from '~/modules/common/toaster/toaster';

/** Whether a person's name, avatar or mention leads to their profile sheet. */
export const hasUserProfiles = () => appConfig.has.userProfiles;

/** Undefined when the app has no profiles: the caller shows the person without a link. */
export function useOpenUserSheet() {
  const navigate = useNavigate();

  if (!hasUserProfiles()) return undefined;
  return (userId: string) => {
    if (!onlineManager.isOnline()) return toastOffline();
    navigate({ to: '.', replace: false, resetScroll: false, search: (prev) => ({ ...prev, userSheetId: userId }) });
  };
}
