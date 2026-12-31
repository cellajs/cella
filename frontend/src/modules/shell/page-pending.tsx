// review:unreviewed

import { useMatches } from '@tanstack/react-router';
import { Suspense } from 'react';
import { useTranslation } from 'react-i18next';
import { useDelayedFlag } from '~/hooks/use-delayed-flag';
import { PageSpinner } from '~/modules/common/spinner';
import { TooltipProvider } from '~/modules/ui/tooltip';
import { useUserStore } from '~/modules/user/user-store';
import { lazyNamed } from '~/utils/lazy-named';

// Lazy: public pages load the root route too.
const AppLayout = lazyNamed(() => import('~/modules/shell/app-layout'), 'AppLayout');

/** The router shows the root's pending component alone until a first load ends: an app page gets its layout here, around the wait. */
export function RootPending() {
  const onAppPage = useMatches({ select: (matches) => matches.some((match) => match.routeId === '/_app') });
  const signedIn = useUserStore((state) => state.user !== null);
  if (!onAppPage || !signedIn) return <PagePending />;

  return (
    <TooltipProvider>
      <Suspense fallback={null}>
        <AppLayout>
          <PagePending />
        </AppLayout>
      </Suspense>
    </TooltipProvider>
  );
}

/** Counted from the spinner, which the router shows after a second. */
const unresponsiveAfterMs = 2000;

export function PagePending() {
  const { t } = useTranslation();
  const unresponsive = useDelayedFlag(true, unresponsiveAfterMs);

  return (
    <>
      <PageSpinner />
      <p role="status" className="text-muted-foreground mt-4 px-4 text-center">
        {unresponsive && t('c:server_unresponsive.text')}
      </p>
    </>
  );
}
