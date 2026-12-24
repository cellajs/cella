// review:unreviewed

import { useNavigate, useRouter } from '@tanstack/react-router';
import { Suspense, useEffect, useEffectEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { appConfig, type ChannelEntityType } from 'shared';
import type { SlotContexts } from '~/lib/placements';
import { isDropdownPress } from '~/modules/common/dropdowner/dropdowner-store';
import { OverlayCloseContext } from '~/modules/common/overlay/overlay-close';
import type { OverlayCloseDetails } from '~/modules/common/overlay/store-helpers';
import { SlotTabHost } from '~/modules/common/page/slot-tab-host';
import { tabText } from '~/modules/common/page/tab-nav-shell';
import {
  getNavTabCandidates,
  type NavTabOptions,
  rendersInDialog,
  resolveNavTabs,
  tabRouteComponent,
  useTabDialog,
} from '~/modules/common/page/tab-routes';
import { PageSpinner } from '~/modules/common/spinner';
import type { TabsChannel } from '~/modules/entities/use-channel-tab-options';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '~/modules/ui/dialog';
import { isHoverContentOpen } from '~/utils/is-hover-content-open';

interface TabDialogProps<C extends ChannelEntityType> {
  channel: TabsChannel & SlotContexts[`${C}.tabs`] & { entityType: C };
  /** The channel's layout route, whose children are its tabs. */
  parentRouteId: string;
  /** The tab bar's options: a declared tab shows only while the bar would show it. */
  options: NavTabOptions;
}

/** The dialog tab that `guardNavTabs` opened over the tab on screen; closing it returns to that tab. */
export function TabDialog<C extends ChannelEntityType>({ channel, parentRouteId, options }: TabDialogProps<C>) {
  const { t } = useTranslation();
  const router = useRouter();
  const navigate = useNavigate();
  const { id, backgroundBelow } = useTabDialog();

  // Kept through the exit animation, which still shows the content
  const [lastId, setLastId] = useState(id);
  if (id && id !== lastId) setLastId(id);
  const tabId = id ?? lastId;

  const tab = tabId === undefined ? undefined : resolveNavTabs(parentRouteId, options).find((candidate) => candidate.id === tabId);
  const declared = tabId !== undefined && getNavTabCandidates(parentRouteId).some((candidate) => candidate.id === tabId);
  // A data tab's host reads its own fresh list and closes the dialog when the tab is gone
  const shows = tabId !== undefined && rendersInDialog(parentRouteId, tabId) && (declared ? !!tab : appConfig.has.ltiPlatform);

  const close = () => {
    if (backgroundBelow) return router.history.back();
    // Without state or mask: the URL shows the tab on screen again
    void navigate({ href: router.state.location.publicHref, replace: true, resetScroll: false });
  };

  // History state that a reload restored may name a tab the person no longer sees
  const closeStale = useEffectEvent(close);
  const stale = !!id && !shows;
  useEffect(() => {
    if (stale) closeStale();
  }, [stale]);

  const handleOpenChange = (_open: boolean, details: OverlayCloseDetails) => {
    if (details.reason === 'escape-key' && isHoverContentOpen()) return;
    if (details.reason === 'outside-press' && isDropdownPress()) return;
    close();
  };

  const RouteComponent = tabId === undefined ? undefined : tabRouteComponent(parentRouteId, tabId);
  const slot: `${C}.tabs` = `${channel.entityType}.tabs`;

  return (
    <Dialog open={!!id && shows} onOpenChange={handleOpenChange} onOpenChangeComplete={(open) => !open && setLastId(undefined)}>
      <DialogContent placement={{ type: 'scroll-outside' }} className="p-6 sm:max-w-5xl">
        <DialogHeader sticky>
          <DialogTitle className="title-line">{tab ? tabText(t, tab) : ''}</DialogTitle>
        </DialogHeader>
        <OverlayCloseContext value={{ close, back: close, surface: 'popup' }}>
          <Suspense fallback={<PageSpinner />}>
            {tabId !== undefined &&
              shows &&
              (RouteComponent ? <RouteComponent /> : <SlotTabHost slot={slot} toolId={tabId} context={channel} onGone={close} />)}
          </Suspense>
        </OverlayCloseContext>
      </DialogContent>
    </Dialog>
  );
}
