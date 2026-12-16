// review:unreviewed

import { useRef } from 'react';
import { useEventListener } from '~/hooks/use-event-listener';
import { dropdowner, type InternalDropdown } from '~/modules/common/dropdowner/dropdowner-store';
import { useSwapFocus } from '~/modules/common/dropdowner/swap-focus';
import { OverlayCloseContext } from '~/modules/common/overlay/overlay-close';
import type { OverlayCloseDetails } from '~/modules/common/overlay/store-helpers';
import { drawerFinalFocusFor, touchInitialFocus } from '~/modules/common/overlay/trigger-focus';
import { Drawer, DrawerContent, DrawerLead, DrawerRowGroup, DrawerTitle, DrawerVirtualKeyboardProvider } from '~/modules/ui/drawer';
import { isHoverContentOpen } from '~/utils/is-hover-content-open';

export function DropdownerDrawer({ dropdown }: { dropdown: InternalDropdown }) {
  const { key, id, open, kind, lead, content, history, triggerRef, triggerLabel } = dropdown;

  const popupRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);

  useSwapFocus({ dropdownKey: key, content, contentRef });

  const close = () => dropdowner.getState().remove(id);
  const back = () => dropdowner.getState().back();
  const canGoBack = history.length > 0;

  const handleOpenChange = (_nextOpen: boolean, eventDetails: OverlayCloseDetails) => {
    if (eventDetails.reason === 'escape-key' && isHoverContentOpen()) return;
    close();
  };

  // Covers a back that changes search params alone: the sheet around the trigger can close with its param
  useEventListener('popstate', close);

  return (
    <Drawer open={open} onOpenChange={handleOpenChange} onOpenChangeComplete={(isOpen) => !isOpen && dropdowner.getState().drop(id)}>
      <DrawerVirtualKeyboardProvider>
        <DrawerContent
          ref={popupRef}
          id={id}
          data-overlay="dropdown"
          // Full height while typing: a filtering list would move the search field.
          className="max-h-[70dvh] in-[.keyboard-open]:h-[calc(100%-1.25rem)]"
          initialFocus={() => touchInitialFocus(popupRef)}
          finalFocus={() => drawerFinalFocusFor(triggerRef, id)}
        >
          {triggerLabel && <DrawerTitle className="sr-only">{triggerLabel}</DrawerTitle>}
          <OverlayCloseContext value={{ close, back, surface: 'drawer', canGoBack }}>
            <div ref={contentRef} className="flex flex-col gap-2 p-4 pb-[calc(1rem+var(--bottom-inset))]">
              {lead && !canGoBack && <DrawerLead className="line-clamp-2">{lead}</DrawerLead>}
              {kind === 'menu' ? <DrawerRowGroup>{content}</DrawerRowGroup> : content}
            </div>
          </OverlayCloseContext>
        </DrawerContent>
      </DrawerVirtualKeyboardProvider>
    </Drawer>
  );
}
