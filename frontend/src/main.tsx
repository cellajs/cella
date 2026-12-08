import '~/lib/zod-config'; // Must run before shared and sdk build their schemas: zod reads jitless as a schema is built
import '~/lib/history-bind'; // Must run before monitoring and the router: they all patch history
import '~/lib/monitoring'; // Next, so an error while the app boots is reported
import '~/lib/embedded-context'; // Must run before the router: it takes a launch's handoff code out of the address
import { LucideProvider } from 'lucide-react';
import { MotionConfig } from 'motion/react';
import { StrictMode } from 'react';
import ReactDOM from 'react-dom/client';
import { Themer } from '~/modules/common/themer';
import '~/styling/tailwind.app.css';
import '~/lib/i18n';
import '~/lib/otel';
import '~/modules'; // Composition root: registers every frontend module before first render
import { client } from 'sdk/client.gen';
import { appConfig } from 'shared';
import { pageOrganizationHeader } from 'shared/page-organization';
import { ApiError } from '~/lib/api';
import { createClientConfig } from '~/lib/api-client';
import { isEmbedded } from '~/lib/embedded-context';
import { memoryBoot } from '~/lib/memory-boot';
import { reportReactError, reportRejectedResponse } from '~/lib/monitoring';
import { AppRouter } from '~/modules/common/app/app-router';
import { ReloadPrompt } from '~/modules/common/reload-prompt';
import { ToasterProvider } from '~/modules/common/toaster/toaster-provider';
import { getPageOrganizationId } from '~/query/lists/org-tenant-ids';
import { MemoryQueryProvider } from '~/query/memory-query-provider';
import { PersistedQueryProvider } from '~/query/persisted-query-provider';
import { checkForUpdate, reloadOntoWaitingWorker } from '~/utils/app-update';
import { canonicalOriginUrl, leaveForCanonicalOrigin } from '~/utils/canonical-origin';
import { initFaviconBadge } from '~/utils/init-favicon-badge';
import { initInputModality } from '~/utils/input-modality';
import { initTextEditingObserver } from '~/utils/text-editing-observer';
import { initViewportObserver } from '~/utils/viewport-observer';

const memoryFetch = await memoryBoot?.loadFetch?.();
client.setConfig(memoryFetch ? { ...createClientConfig(), fetch: memoryFetch } : createClientConfig());
client.interceptors.request.use((request) => {
  const organizationId = getPageOrganizationId();
  if (organizationId) request.headers.set(pageOrganizationHeader, organizationId);
  return request;
});
// An error after an ok response is the SDK's response check refusing the body: report it, then rethrow it unchanged.
// A TypeError is the body's read failing, as when a navigation cuts it off.
client.interceptors.error.use((error, response, request) => {
  if (response?.ok && !(error instanceof TypeError)) reportRejectedResponse(error, request ? new URL(request.url).pathname : '', response.status);
  // A refused body or a server error can mean a newer release is out: look for it now, not at the next periodic check.
  // A failed status reaches here as the ApiError the client's fetch threw, with no response.
  if (response?.ok || (error instanceof ApiError && error.status >= 500)) void checkForUpdate();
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

// In dev server mode, unregister any lingering service workers left by `pnpm offline`.
if (import.meta.env.DEV && 'serviceWorker' in navigator) {
  navigator.serviceWorker.getRegistrations().then((registrations) => {
    for (const registration of registrations) {
      registration.unregister();
      console.debug('[Dev] Unregistered lingering service worker:', registration.scope);
    }
  });
}

const canonicalUrl = canonicalOriginUrl(window.location, appConfig.frontendUrl, appConfig.mode);

if (canonicalUrl) {
  // No render, so this host registers no service worker of its own.
  void leaveForCanonicalOrigin(canonicalUrl);
} else if (!(await reloadOntoWaitingWorker())) {
  ReactDOM.createRoot(root, {
    onUncaughtError: (error, errorInfo) => reportReactError('uncaught', error, errorInfo.componentStack),
    onCaughtError: (error, errorInfo) => reportReactError('boundary', error, errorInfo.componentStack),
  }).render(
    <StrictMode>
      <Themer />
      <MotionConfig reducedMotion="user">
        {/* size="1rem" mirrors the :where(svg.lucide) default in the width/height attributes; LucideConfig types size as a number. */}
        <LucideProvider size={'1rem' as unknown as number} strokeWidth={appConfig.theme.strokeWidth}>
          <QueryProvider>
            <AppRouter />
            {/* Outside the router: the root error page replaces the root route's component, and both outlive it. After a
             reload an embedded page holds no token and asks to be opened again: an update applies at its next open. */}
            {!memoryBoot && !isEmbedded && <ReloadPrompt />}
            <ToasterProvider />
          </QueryProvider>
        </LucideProvider>
      </MotionConfig>
    </StrictMode>,
  );
}
