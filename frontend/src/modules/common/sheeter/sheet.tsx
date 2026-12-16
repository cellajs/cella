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

  const closeSheet = () => {
    sheeter.getState().remove(id);
    dialoger.getState().removeAll();
  };

  const handleOpenChange = (_nextOpen: boolean, eventDetails: OverlayCloseDetails) => {
    if (eventDetails.reason === 'escape-key' && isHoverContentOpen()) return;
    if (eventDetails.reason === 'escape-key' && !closeSheetOnEsc) {
      // Lets Escape through: the page's own handler closes this sheet.
      eventDetails.cancel();
      eventDetails.allowPropagation();
      return;
    }

    if (eventDetails.reason === 'outside-press') {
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
      // A modal popup hides the page beside it from assistive technology.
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
        // `wrapTab` keeps Tab in: Base UI's focus trap would hide the page beside the sheet.
        onKeyDown={pinned ? wrapTab : undefined}
      >
        {title && (
          <SheetHeader sticky className={sheet.titleHidden ? 'hidden' : undefined}>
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
