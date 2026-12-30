// review:unreviewed

import { useIsMutating } from '@tanstack/react-query';
import { ExternalLinkIcon, LoaderCircleIcon } from 'lucide-react';
import { type ReactNode, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { appConfig } from 'shared';
import { useOnlineManager } from '~/hooks/use-online-manager';
import { isUpdateRequired } from '~/lib/api';
import { KeyedTrans } from '~/modules/common/keyed-trans';
import { toaster } from '~/modules/common/toaster/toaster';
import { replaysAfterReload } from '~/query/writes/mutation-queue';
import { getRouter } from '~/routes/-router-instance';
import { reloadApp, takeOverSearchParam } from '~/service-worker/app-update';
import { blockIdleTakeover } from '~/service-worker/idle-takeover';
import { useWaitingUpdate, waitingUpdateStore } from '~/service-worker/waiting-update-store';
import { dateShort } from '~/utils/format-date';

const reloadToastId = 'reload-prompt';

/** Shows a reload toast while a new version waits to take over. */
export function ReloadPrompt() {
  const { t } = useTranslation();
  const update = useWaitingUpdate();
  const isOnline = useOnlineManager();
  const isWriting = useIsMutating({ predicate: (mutation) => !replaysAfterReload(mutation) }) > 0;
  const isHeld = useIsMutating({ predicate: ({ state }) => isUpdateRequired(state.failureReason) }) > 0;

  // A write on its way counts as unsaved work.
  useEffect(() => (isWriting ? blockIdleTakeover() : undefined), [isWriting]);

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
      <KeyedTrans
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
        onClose: () => waitingUpdateStore.getState().setUpdate(null),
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
      // The page lives on when the person picks Stay in the browser's question about unsaved work.
      void reloadApp().then(() => showPrompt(false));
    };

    // Reruns re-add under the same id, which updates the open toast in place
    showPrompt(false);
  }, [update, t, isOnline, isHeld]);

  return null;
}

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
