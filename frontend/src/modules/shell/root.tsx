// review:unreviewed

import { useQueryClient } from '@tanstack/react-query';
import { HeadContent, Outlet, useRouter, useRouterState } from '@tanstack/react-router';
import { Suspense, useEffect } from 'react';
import { appConfig } from 'shared';
import { useDelayedFlag } from '~/hooks/use-delayed-flag';
import { useOnlineManager } from '~/hooks/use-online-manager';
import { useCutTextTitle } from '~/modules/shell/use-cut-text-title';
import { TooltipProvider } from '~/modules/ui/tooltip';
import { lazyNamed } from '~/utils/lazy-named';

const Devtools = __DEV_TOOLS__ ? lazyNamed(() => import('~/modules/common/devtools/devtools'), 'Devtools') : () => null;
const GleapSupport = lazyNamed(() => import('~/modules/common/chat-support/gleap-support'), 'GleapSupport');

export function Root() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const isOnline = useOnlineManager();
  // Chat support loads after the first page has settled.
  const chatSupportDue = useDelayedFlag(true, 5000);
  // The support widget reads the page's address, and a share page's fragment holds its code.
  const secretFragment = useRouterState({ select: (state) => state.matches.some((match) => match.staticData.secretFragment) });
  useCutTextTitle();

  // An error is not kept across navigations: a route that mounts a failed query again reads again.
  useEffect(
    () =>
      router.subscribe('onBeforeRouteMount', () =>
        queryClient.removeQueries({
          predicate: (query) =>
            query.state.status === 'error' && query.state.data === undefined && query.state.fetchStatus === 'idle' && query.getObserversCount() === 0,
        }),
      ),
    [router, queryClient],
  );

  return (
    <TooltipProvider>
      <HeadContent />
      <Outlet />
      <Suspense fallback={null}>{chatSupportDue && appConfig.has.chatSupport && isOnline && !secretFragment && <GleapSupport />}</Suspense>
      <Suspense fallback={null}>
        <Devtools />
      </Suspense>
    </TooltipProvider>
  );
}
