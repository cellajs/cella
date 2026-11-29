import { onlineManager } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { appConfig } from 'shared';
import { toastOffline } from '~/modules/common/toaster/toaster';

/** Whether a person's name, avatar or mention leads to their profile sheet (`has.userProfiles`). */
export const hasUserProfiles = () => appConfig.has.userProfiles;

/**
 * Opens a user's profile sheet from where the caller is, through the `userSheetId` search param; offline it says the sheet
 * needs a connection. Undefined while the app has no profiles: the caller then shows the person without a link.
 */
export function useOpenUserSheet() {
  const navigate = useNavigate();

  if (!hasUserProfiles()) return undefined;
  return (userId: string) => {
    if (!onlineManager.isOnline()) return toastOffline();
    navigate({ to: '.', replace: false, resetScroll: false, search: (prev) => ({ ...prev, userSheetId: userId }) });
  };
}
