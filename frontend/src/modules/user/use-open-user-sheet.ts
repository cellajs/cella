// review:unreviewed

import { onlineManager } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import type { MouseEvent } from 'react';
import { appConfig } from 'shared';
import { isEmbedded } from '~/lib/embedded-context';
import { keepTabSheet } from '~/modules/common/page/tab-sheet-state';
import { toastOffline } from '~/modules/common/toaster/toaster';
import { isModifiedClick } from '~/utils/is-modified-click';

/** Whether a person's name, avatar or mention leads to their profile sheet. */
export const hasUserProfiles = () => appConfig.has.userProfiles;

/** False when the app has no profiles, or in an embedded frame, which mounts no user sheet: a person then shows without a link. */
export const opensUserSheets = () => hasUserProfiles() && !isEmbedded;

const toUserSheet = (userId: string) =>
  ({ to: '.', resetScroll: false, search: (prev: Record<string, unknown>) => ({ ...prev, userSheetId: userId }), state: keepTabSheet }) as const;

/** For a `Link` to a person's sheet, where `opensUserSheets()`. */
export const userSheetLinkProps = (userId: string) => ({
  ...toUserSheet(userId),
  onClick: (event: MouseEvent) => {
    if (onlineManager.isOnline() || isModifiedClick(event)) return;
    event.preventDefault();
    toastOffline('c:offline.open_profile');
  },
});

/** Undefined unless `opensUserSheets()`. */
export function useOpenUserSheet() {
  const navigate = useNavigate();

  if (!opensUserSheets()) return undefined;
  return (userId: string) => {
    if (!onlineManager.isOnline()) return toastOffline('c:offline.open_profile');
    void navigate(toUserSheet(userId));
  };
}
