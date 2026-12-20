// review:reviewed by:flipvanhaaren (2026-12-12, d70163f3)

import '~/lib/zod-config'; // Must run before shared and sdk build schemas: zod reads jitless when a schema is built
import '~/lib/history-bind'; // Must run before monitoring and the router: they all patch history
import '~/lib/embedded-context'; // Must run before the router: it takes a launch's handoff code out of the address
import '~/lib/monitoring'; // Reports an error while the app boots: the user store it reads loads first, with memory-boot
import '~/lib/i18n';

import { LucideProvider } from 'lucide-react';
import { MotionConfig } from 'motion/react';
import { StrictMode } from 'react';
import ReactDOM from 'react-dom/client';
import { initThemer } from '~/modules/shell/themer';
import '~/styling/tailwind.app.css';
import '~/modules'; // Composition root: registers every frontend module before first render
import { client } from 'sdk/client.gen';
import { appConfig } from 'shared';
import { pageOrganizationHeader } from 'shared/page-organization';
import { createClientConfig } from '~/lib/api-client';
import { isEmbedded } from '~/lib/embedded-context';
import { initInputModality } from '~/lib/input-modality';
import { memoryBoot } from '~/lib/memory-boot';
import { reportReactError, reportRejectedResponse } from '~/lib/monitoring';
import { ToasterProvider } from '~/modules/common/toaster/toaster-provider';
import { AppRouter } from '~/modules/shell/app-router';
import { initCutTextTitle } from '~/modules/shell/cut-text-title';
import { initEmbeddedPresentation } from '~/modules/shell/init-embedded-presentation';
import { initFaviconBadge } from '~/modules/shell/init-favicon-badge';
import { ReloadPrompt } from '~/modules/shell/reload-prompt';
import { initTextEditingObserver } from '~/modules/shell/text-editing-observer';
import { initViewportObserver } from '~/modules/shell/viewport-observer';
import { getPageOrganizationId } from '~/query/lists/org-tenant-ids';
import { MemoryQueryProvider } from '~/query/memory-query-provider';
import { PersistedQueryProvider } from '~/query/persisted-query-provider';
import { registersWorker, reloadOntoWaitingWorker } from '~/service-worker/app-update';
import { registerWorker } from '~/service-worker/register-worker';

client.setConfig(memoryBoot?.fetch ? { ...createClientConfig(), fetch: memoryBoot.fetch } : createClientConfig());
client.interceptors.request.use((request) => {
  const organizationId = getPageOrganizationId();
  if (organizationId) request.headers.set(pageOrganizationHeader, organizationId);
  return request;
});
// An error after an ok response is the SDK's response check refusing the body; a TypeError is a failed body read.
client.interceptors.error.use((error, response, request) => {
  if (response?.ok && !(error instanceof TypeError)) reportRejectedResponse(error, request ? new URL(request.url).pathname : '', response.status);
  return error;
});

const QueryProvider = memoryBoot ? MemoryQueryProvider : PersistedQueryProvider;

const root = document.getElementById('root');
if (!root) throw new Error('Root element not found');

if (appConfig.asciiArt.length) console.info(appConfig.asciiArt.join('\n'));

initFaviconBadge(appConfig.mode);
initViewportObserver();
initTextEditingObserver();
initInputModality();
initCutTextTitle();
initThemer();
if (isEmbedded) void initEmbeddedPresentation();

// Removes the service workers a `pnpm offline` run left behind.
if (import.meta.env.DEV && 'serviceWorker' in navigator) {
  navigator.serviceWorker.getRegistrations().then((registrations) => {
    for (const registration of registrations) {
      registration.unregister();
      console.debug('[Dev] Unregistered lingering service worker:', registration.scope);
    }
  });
}

if (!(await reloadOntoWaitingWorker())) {
  void registerWorker();
  ReactDOM.createRoot(root, {
    onUncaughtError: (error, errorInfo) => reportReactError('uncaught', error, errorInfo.componentStack),
    onCaughtError: (error, errorInfo) => reportReactError('boundary', error, errorInfo.componentStack),
  }).render(
    <StrictMode>
      <MotionConfig reducedMotion="user">
        {/* The attributes repeat the :where(svg.lucide) default of 1rem. */}
        <LucideProvider size="1rem" strokeWidth={appConfig.theme.strokeWidth}>
          <QueryProvider>
            <AppRouter />
            {/* Outside the router: both outlive the root route's component when the root error page replaces it. */}
            {registersWorker() && <ReloadPrompt />}
            <ToasterProvider />
          </QueryProvider>
        </LucideProvider>
      </MotionConfig>
    </StrictMode>,
  );
}
