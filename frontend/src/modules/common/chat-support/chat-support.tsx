// review:unreviewed

import { useRouterState } from '@tanstack/react-router';
import { Suspense, useEffect, useState } from 'react';
import { useDelayedFlag } from '~/hooks/use-delayed-flag';
import { useOnlineManager } from '~/hooks/use-online-manager';
import { whenPageOpened } from '~/lib/page-visibility';
import { lazyNamed } from '~/utils/lazy-named';

const GleapSupport = lazyNamed(() => import('~/modules/common/chat-support/gleap-support'), 'GleapSupport');

/** Loads the support widget once the first page has settled. */
export function ChatSupport() {
  const isOnline = useOnlineManager();
  const [isOpened, setIsOpened] = useState(false);
  useEffect(() => {
    void whenPageOpened().then(() => setIsOpened(true));
  }, []);
  const isDue = useDelayedFlag(isOpened, 5000);
  // The widget reads the page's address, and a share page's fragment holds its code.
  const hasSecretFragment = useRouterState({ select: (state) => state.matches.some((match) => match.staticData.secretFragment) });

  if (!isOnline || !isDue || hasSecretFragment) return null;

  return (
    <Suspense fallback={null}>
      <GleapSupport />
    </Suspense>
  );
}
