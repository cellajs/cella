// review:unreviewed

import { HeadContent, Outlet } from '@tanstack/react-router';
import { Suspense } from 'react';
import { appConfig } from 'shared';
import { ChatSupport } from '~/modules/common/chat-support/chat-support';
import { TooltipProvider } from '~/modules/ui/tooltip';
import { lazyNamed } from '~/utils/lazy-named';

const Devtools = __DEV_TOOLS__ ? lazyNamed(() => import('~/modules/common/devtools/devtools'), 'Devtools') : () => null;

export function Root() {
  return (
    <TooltipProvider>
      <HeadContent />
      <Outlet />
      {appConfig.has.chatSupport && <ChatSupport />}
      <Suspense fallback={null}>
        <Devtools />
      </Suspense>
    </TooltipProvider>
  );
}
