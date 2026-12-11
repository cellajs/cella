// review status:unreviewed

import { getSerwist } from 'virtual:serwist';
import { type MutationFilters, onlineManager, useIsMutating } from '@tanstack/react-query';
import { ExternalLinkIcon, LoaderCircleIcon } from 'lucide-react';
import { type ReactNode, useEffect, useState } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { appConfig } from 'shared';
import { useOnlineManager } from '~/hooks/use-online-manager';
import { isUpdateRequired } from '~/lib/api';
import { toaster } from '~/modules/common/toaster/toaster';
import { queryClient } from '~/query/query-client';
import { getRouter } from '~/routes/-router-instance';
import { checkForUpdate, readWaitingRelease, registersWorker, reloadApp, takeOverSearchParam, type WaitingRelease } from '~/utils/app-update';
import { dateShort } from '~/utils/date-short';
import { blockIdleTakeover, watchForIdleTakeover } from '~/utils/idle-takeover';

/** A paused write, or one held for this update, whose key has mutation defaults: it is stored and a reload restores it with its `mutationFn`. */
const replaysAfterReload: NonNullable<MutationFilters['predicate']> = ({ state, options }) =>
  (state.isPaused || isUpdateRequired(state.failureReason)) &&
  !!options.mutationKey &&
  !!queryClient.getMutationDefaults(options.mutationKey).mutationFn;

const swUpdateInterval = 15 * 60 * 1000;
const reloadToastId = 'reload-prompt';

/** Opens the changelog in a new tab that takes over first: the old worker would serve the old changelog. */
function ChangelogLink({ children }: { children?: ReactNode }) {
  const { t } = useTranslation();
  const { href } = getRouter().buildLocation({ to: '/docs/page/$', params: { _splat: 'changelog' } });

  return (
    <a href={`${href}?${takeOverSearchParam}`} target="_blank" rel="noopener" className="link-inline whitespace-nowrap">
      {children}
      <ExternalLinkIcon className="ml-0.5 inline size-3" />
      <span className="sr-only"> {t('c:changelog')}</span>
    </a>
  );
}

/** Registers the service worker and shows a reload toast while a new version waits to take over. */
export function ReloadPrompt() {
  const { t } = useTranslation();
  // Set once a new version waits, with its release when the waiting worker names one newer than this page's.
  const [update, setUpdate] = useState<{ release: WaitingRelease | undefined }>();
  const waiting = !!update;
  const isOnline = useOnlineManager();
  const isWriting = useIsMutating({ predicate: (mutation) => !replaysAfterReload(mutation) }) > 0;
  const isHeld = useIsMutating({ predicate: ({ state }) => isUpdateRequired(state.failureReason) }) > 0;

  useEffect(() => {
    // The dev server serves no worker; main.tsx unregisters leftovers.
    if (!registersWorker()) return;
    const cleanups: (() => void)[] = [];
    let cancelled = false;

    void (async () => {
      const serwist = await getSerwist();
      if (!serwist || cancelled) return;
      const onWaiting = () =>
        void readWaitingRelease().then((release) => {
          if (!cancelled) setUpdate({ release });
        });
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
    if (!update) return;

    // Development reloads without a prompt, once online: an offline reload stays on this release.
    if (appConfig.mode === 'development') {
      if (isOnline) void reloadApp();
      return;
    }

    const { release } = update;
    const message = isHeld ? (
      t('c:refresh_pwa_app.required')
    ) : release ? (
      <Trans
        t={t}
        i18nKey="c:refresh_pwa_app.available_since"
        values={{ version: release.version, date: dateShort(release.behindSince, 'day') }}
        components={{ version_anchor: <ChangelogLink /> }}
      />
    ) : (
      t('c:refresh_pwa_app.text')
    );

    const showPrompt = (reloading: boolean) =>
      toaster(<span className="font-normal">{message}</span>, {
        id: reloadToastId,
        timeout: 0,
        data: { hideClose: true },
        onClose: () => setUpdate(undefined),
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
  }, [update, t, isOnline, isHeld]);

  return null;
}
