// review:unreviewed

import { useRef } from 'react';
import { dialoger, type InternalDialog } from '~/modules/common/dialoger/dialoger-store';
import { isDropdownPress } from '~/modules/common/dropdowner/dropdowner-store';
import { OverlayCloseContext } from '~/modules/common/overlay/overlay-close';
import type { OverlayCloseDetails } from '~/modules/common/overlay/store-helpers';
import { drawerFinalFocusFor, touchInitialFocus } from '~/modules/common/overlay/trigger-focus';
import { Drawer, DrawerContent, DrawerDescription, DrawerHeader, DrawerTitle } from '~/modules/ui/drawer';
import { cn } from '~/utils/cn';
import { isHoverContentOpen } from '~/utils/is-hover-content-open';

export function DialogerDrawer({ dialog }: { dialog: InternalDialog }) {
  const { id, open, title, titleHidden, description, className, content, triggerRef, keepOpen } = dialog;

  const popupRef = useRef<HTMLDivElement>(null);

  const close = () => dialoger.getState().remove(id);

  const handleOpenChange = (_nextOpen: boolean, eventDetails: OverlayCloseDetails) => {
    if (eventDetails.reason === 'escape-key' && isHoverContentOpen()) return;
    if (eventDetails.reason === 'outside-press' && isDropdownPress()) return;
    // Cancelled, the drawer still handles Android's next back gesture
    if (keepOpen?.()) return eventDetails.cancel();
    close();
  };

  return (
    <Drawer open={open} onOpenChange={handleOpenChange} onOpenChangeComplete={(isOpen) => !isOpen && dialoger.getState().drop(id)}>
      <DrawerContent
        ref={popupRef}
        id={id}
        data-overlay="dialog"
        className={className}
        initialFocus={() => touchInitialFocus(popupRef)}
        finalFocus={() => drawerFinalFocusFor(triggerRef, id)}
      >
        {title && (
          <DrawerHeader
            sticky
            className={cn(description && 'group-has-data-[slot=drawer-row-group]/drawer-content:sr-only', titleHidden && 'hidden')}
          >
            <DrawerTitle className="title-line">{title}</DrawerTitle>
          </DrawerHeader>
        )}
        {description && (
          <DrawerDescription className="group-has-data-[slot=drawer-row-group]/drawer-content:text-foreground pb-6 group-has-data-[slot=drawer-row-group]/drawer-content:pt-4 group-has-data-[slot=drawer-row-group]/drawer-content:text-balance">
            {description}
          </DrawerDescription>
        )}
        <div className="px-3 pb-3">
          <OverlayCloseContext value={{ close, back: close, surface: 'drawer' }}>{content}</OverlayCloseContext>
        </div>
      </DrawerContent>
    </Drawer>
  );
}
