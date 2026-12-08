import { getSerwist } from 'virtual:serwist';
import { type MutationFilters, onlineManager, useIsMutating } from '@tanstack/react-query';
import { LoaderCircleIcon } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { appConfig } from 'shared';
import { useOnlineManager } from '~/hooks/use-online-manager';
import { toaster } from '~/modules/common/toaster/toaster';
import { queryClient } from '~/query/query-client';
import { checkForUpdate, reloadApp } from '~/utils/app-update';
import { blockIdleTakeover, watchForIdleTakeover } from '~/utils/idle-takeover';

/** A paused write whose key has mutation defaults: it is stored and a reload restores it with its `mutationFn`. */
const replaysAfterReload: NonNullable<MutationFilters['predicate']> = ({ state, options }) =>
  state.isPaused && !!options.mutationKey && !!queryClient.getMutationDefaults(options.mutationKey).mutationFn;

const swUpdateInterval = 15 * 60 * 1000;
const reloadToastId = 'reload-prompt';

/**
 * Registers the service worker and, when a new version is waiting, shows a persistent toast to reload. The version
 * takes over by itself once no tab is in use.
 */
export function ReloadPrompt() {
  const { t } = useTranslation();
  // True once a new version is installed and waits to take over
  const [waiting, setWaiting] = useState(false);
  const isOnline = useOnlineManager();
  const isWriting = useIsMutating({ predicate: (mutation) => !replaysAfterReload(mutation) }) > 0;

  useEffect(() => {
    // The dev server serves no worker (main.tsx unregisters leftovers); a build without the PWA has none.
    if (!appConfig.has.pwa || import.meta.env.DEV) return;
    const cleanups: (() => void)[] = [];
    let cancelled = false;

    void (async () => {
      const serwist = await getSerwist();
      if (!serwist || cancelled) return;
      const onWaiting = () => setWaiting(true);
      serwist.addEventListener('waiting', onWaiting);
      cleanups.push(() => serwist.removeEventListener('waiting', onWaiting));
      const registration = await serwist.register().catch((error: unknown) => console.info('SW registration error', error));
      if (!registration || cancelled) return;
      console.debug('[ServiceWorker] Registered');

      const interval = setInterval(() => void checkForUpdate(), swUpdateInterval);

      const check = () => {
        if (document.visibilityState === 'visible') void checkForUpdate();
      };
      document.addEventListener('visibilitychange', check);
      const unsubscribeOnline = onlineManager.subscribe((online) => {
        if (online) check();
      });
      cleanups.push(() => {
        clearInterval(interval);
        document.removeEventListener('visibilitychange', check);
        unsubscribeOnline();
      });
    })();

    return () => {
      cancelled = true;
      for (const cleanup of cleanups) cleanup();
    };
  }, []);

  useEffect(() => (waiting ? watchForIdleTakeover() : undefined), [waiting]);
  // A write on its way counts as unsaved work.
  useEffect(() => (waiting && isWriting ? blockIdleTakeover() : undefined), [waiting, isWriting]);

  useEffect(() => {
    if (!waiting) return;

    // In development, auto-reload on SW update (skip prompt during offline:watch). Offline the reload stays on this
    // release and would find the worker waiting again: it waits for the connection.
    if (appConfig.mode === 'development') {
      if (isOnline) void reloadApp();
      return;
    }

    const showPrompt = (reloading: boolean) =>
      toaster(<span className="font-normal">{t('c:refresh_pwa_app.text')}</span>, {
        id: reloadToastId,
        timeout: 0,
        data: { hideClose: true },
        onClose: () => setWaiting(false),
        actionProps: {
          disabled: reloading,
          'aria-busy': reloading || undefined,
          onClick: reload,
          children: (
            <span className="relative inline-flex items-center">
              <span className={reloading ? 'invisible' : undefined}>{t('c:reload')}</span>
              {reloading && <LoaderCircleIcon className="absolute inset-0 m-auto animate-spin" />}
            </span>
          ),
        },
      });

    // The button spins through the new worker's activate phase
    const reload = () => {
      showPrompt(true);
      void reloadApp();
    };

    // Reruns re-add under the same id, which updates the open toast in place
    showPrompt(false);
  }, [waiting, t, isOnline]);

  return null;
}
