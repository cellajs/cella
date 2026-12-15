// review:unreviewed

import { useRef } from 'react';
import { dialoger } from '~/modules/common/dialoger/dialoger-store';
import { isDropdownOpen } from '~/modules/common/dropdowner/dropdowner-store';
import { OverlayCloseContext } from '~/modules/common/overlay/overlay-close';
import type { OverlayCloseDetails } from '~/modules/common/overlay/store-helpers';
import { finalFocusFor, touchInitialFocus } from '~/modules/common/overlay/trigger-focus';
import { ContentKeyTransition } from '~/modules/common/sheeter/content-key-transition';
import { type InternalSheet, sheeter } from '~/modules/common/sheeter/sheeter-store';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '~/modules/ui/sheet';
import { cn } from '~/utils/cn';
import { isHoverContentOpen } from '~/utils/is-hover-content-open';
import { wrapTab } from '~/utils/wrap-tab';

export function SheeterSheet({ sheet }: { sheet: InternalSheet }) {
  const { id, modal, title, description, pinned, closeSheetOnEsc } = sheet;

  const popupRef = useRef<HTMLDivElement>(null);

  // Closing the sheet also closes every open dialog
  const closeSheet = () => {
    sheeter.getState().remove(id);
    dialoger.getState().removeAll();
  };

  const handleOpenChange = (_nextOpen: boolean, eventDetails: OverlayCloseDetails) => {
    if (eventDetails.reason === 'escape-key' && isHoverContentOpen()) return;
    if (eventDetails.reason === 'escape-key' && !closeSheetOnEsc) {
      // Base UI would prevent and stop Escape here: the page's own handler closes this sheet
      eventDetails.cancel();
      eventDetails.allowPropagation();
      return;
    }

    if (eventDetails.reason === 'outside-press') {
      // A press in a dropdown or a dialog keeps the sheet open
      if (isDropdownOpen() || dialoger.getState().dialogs.some((dialog) => dialog.open)) return;

      // A button that toggles this sheet closes it with its own click: closing here makes that click reopen it
      const target = eventDetails.event?.target;
      if (target instanceof Element && target.closest(`[data-toggles-sheet="${id}"]`)) return;
    }

    closeSheet();
  };

  return (
    <Sheet
      open={sheet.open}
      onOpenChange={handleOpenChange}
      onOpenChangeComplete={(isOpen) => !isOpen && sheeter.getState().drop(id)}
      // A modal popup would hide the page beside a pinned sheet from assistive technology
      modal={pinned ? false : modal}
      // Also keeps a non-modal popup open when focus leaves it
      disablePointerDismissal={pinned || sheet.disablePointerDismissal}
    >
      <SheetContent
        ref={popupRef}
        id={String(id)}
        side={sheet.side}
        overlay={modal === true}
        className={cn('items-start', sheet.className)}
        initialFocus={() => touchInitialFocus(popupRef)}
        finalFocus={() => finalFocusFor(sheet.triggerRef, String(id))}
        // A pinned sheet wraps Tab by hand: Base UI's trap hides the page beside it, and its focus bridges lead out
        onKeyDown={pinned ? wrapTab : undefined}
      >
        {title && (
          <SheetHeader sticky className={sheet.titleHidden ? 'hidden' : undefined}>
            {/* Clips only sideways: an avatar or a tile in the title stands taller than the line and shows whole */}
            <SheetTitle className="h-6 min-w-0 overflow-x-clip leading-6 text-ellipsis whitespace-nowrap">{title}</SheetTitle>
            {sheet.titleAside}
          </SheetHeader>
        )}
        {description && <SheetDescription>{description}</SheetDescription>}
        <OverlayCloseContext value={{ close: closeSheet, back: closeSheet, surface: 'popup' }}>
          <ContentKeyTransition contentKey={sheet.contentKey}>{sheet.content}</ContentKeyTransition>
        </OverlayCloseContext>
      </SheetContent>
    </Sheet>
  );
}
