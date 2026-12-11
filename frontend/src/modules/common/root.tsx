// review status:unreviewed

import { useQueryClient } from '@tanstack/react-query';
import { HeadContent, Outlet, useRouter, useRouterState } from '@tanstack/react-router';
import { Suspense, useEffect } from 'react';
import { appConfig } from 'shared';
import { useCutTextTitle } from '~/hooks/use-cut-text-title';
import { useLazyComponent } from '~/hooks/use-lazy-component';
import { useOnlineManager } from '~/hooks/use-online-manager';
import { TooltipProvider } from '~/modules/ui/tooltip';
import { lazyNamed } from '~/utils/lazy-named';

const Devtools = __DEV_TOOLS__ ? lazyNamed(() => import('~/modules/common/devtools/devtools'), 'Devtools') : () => null;

function NoChatSupport() {
  return null;
}

// The React Compiler cannot lower an `import()` inside a component, so the dynamic import lives at module level
const loadChatSupport = () => import('~/modules/common/gleap-support');

export function Root() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const isOnline = useOnlineManager();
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

  const GleapSupport = useLazyComponent(
    () => (appConfig.has.chatSupport && isOnline && !secretFragment ? loadChatSupport() : Promise.resolve({ GleapSupport: NoChatSupport })),
    'GleapSupport',
    5000,
  );

  return (
    <TooltipProvider delay={300} timeout={400}>
      <HeadContent />
      <Outlet />
      <Suspense fallback={null}>{GleapSupport && !secretFragment ? <GleapSupport /> : null}</Suspense>
      <Suspense fallback={null}>
        <Devtools />
      </Suspense>
    </TooltipProvider>
  );
}
