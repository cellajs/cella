// review status:unreviewed

import { useEffect, useState } from 'react';
import { uiStore } from '~/modules/ui/ui-store';

/** The hint stays for the whole first visit: the mount reads its seen state once, before `key` is marked seen. */
export const useFirstTimeHint = (key: string, canShow: boolean) => {
  const [isFirstTime] = useState(() => !uiStore.getState().hintsSeen.includes(key));
  const isShowing = isFirstTime && canShow;

  useEffect(() => {
    if (isShowing) uiStore.getState().setHintSeen(key);
  }, [isShowing, key]);

  return isShowing;
};
