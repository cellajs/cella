// review:unreviewed

import { useRef } from 'react';
import { dialoger } from '~/modules/common/dialoger/dialoger-store';
import { isDropdownPress } from '~/modules/common/dropdowner/dropdowner-store';
import { OverlayCloseContext } from '~/modules/common/overlay/overlay-close';
import type { OverlayCloseDetails } from '~/modules/common/overlay/store-helpers';
import { drawerFinalFocusFor, touchInitialFocus } from '~/modules/common/overlay/trigger-focus';
import { ContentKeyTransition } from '~/modules/common/sheeter/content-key-transition';
import { type InternalSheet, sheeter } from '~/modules/common/sheeter/sheeter-store';
import { hasSpotlightIn } from '~/modules/common/spotlighter/spotlighter-store';
import { Drawer, DrawerContent, DrawerDescription, DrawerHeader, DrawerTitle } from '~/modules/ui/drawer';
import { cn } from '~/utils/cn';
import { isHoverContentOpen } from '~/utils/is-hover-content-open';

const sideToSwipeDirection = { top: 'up', bottom: 'down', left: 'left', right: 'right' } as const;

export function SheeterDrawer({ sheet }: { sheet: InternalSheet }) {
  const { id, open, title, titleHidden, titleAside, description, className, content, contentKey, triggerRef, side } = sheet;

  const popupRef = useRef<HTMLDivElement>(null);

  const close = () => {
    sheeter.getState().remove(id);
    dialoger.getState().removeAll();
  };

  const handleOpenChange = (_nextOpen: boolean, eventDetails: OverlayCloseDetails) => {
    if (eventDetails.reason === 'escape-key' && isHoverContentOpen()) return;
    if (eventDetails.reason === 'escape-key' && hasSpotlightIn(popupRef.current)) {
      eventDetails.cancel();
      eventDetails.allowPropagation();
      return;
    }
    if (eventDetails.reason === 'outside-press' && isDropdownPress()) return;
    close();
  };

  return (
    <Drawer
      open={open}
      onOpenChange={handleOpenChange}
      onOpenChangeComplete={(isOpen) => !isOpen && sheeter.getState().drop(id)}
      swipeDirection={sideToSwipeDirection[side]}
    >
      <DrawerContent
        ref={popupRef}
        id={id}
        className={className}
        initialFocus={() => touchInitialFocus(popupRef)}
        finalFocus={() => drawerFinalFocusFor(triggerRef, id)}
      >
        {title && (
          <DrawerHeader sticky className={cn(titleHidden && 'hidden')}>
            <DrawerTitle className="title-line">{title}</DrawerTitle>
            {titleAside}
          </DrawerHeader>
        )}
        {description && <DrawerDescription>{description}</DrawerDescription>}
        <OverlayCloseContext value={{ close, back: close, surface: 'drawer' }}>
          <ContentKeyTransition contentKey={contentKey}>{content}</ContentKeyTransition>
        </OverlayCloseContext>
      </DrawerContent>
    </Drawer>
  );
}
