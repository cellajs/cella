// review:unreviewed

import { useEffect, useRef } from 'react';
import { dialoger } from '~/modules/common/dialoger/dialoger-store';
import { isDropdownPress } from '~/modules/common/dropdowner/dropdowner-store';
import { OverlayCloseContext } from '~/modules/common/overlay/overlay-close';
import type { OverlayCloseDetails } from '~/modules/common/overlay/store-helpers';
import { finalFocusFor, touchInitialFocus } from '~/modules/common/overlay/trigger-focus';
import { ContentKeyTransition } from '~/modules/common/sheeter/content-key-transition';
import { type InternalSheet, sheeter } from '~/modules/common/sheeter/sheeter-store';
import { hasSpotlightIn } from '~/modules/common/spotlighter/spotlighter-store';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '~/modules/ui/sheet';
import { cn } from '~/utils/cn';
import { isHoverContentOpen } from '~/utils/is-hover-content-open';
import { wrapTab } from '~/utils/wrap-tab';

export function SheeterSheet({ sheet }: { sheet: InternalSheet }) {
  const {
    id,
    open,
    title,
    titleHidden,
    titleAside,
    description,
    className,
    content,
    contentKey,
    triggerRef,
    side,
    pinned,
    keepMounted,
    closeSheetOnEsc,
  } = sheet;

  const popupRef = useRef<HTMLDivElement>(null);

  // Without `keepMounted` a sheet that closed earlier has no popup left whose exit could drop it
  useEffect(() => {
    if (!open && !keepMounted && !popupRef.current) sheeter.getState().drop(id);
  }, [open, keepMounted, id]);

  // A modal popup hides the page beside it from assistive technology.
  const modal = pinned ? false : sheet.modal;

  const close = () => {
    sheeter.getState().remove(id);
    dialoger.getState().removeAll();
  };

  const handleOpenChange = (_nextOpen: boolean, eventDetails: OverlayCloseDetails) => {
    if (eventDetails.reason === 'escape-key' && isHoverContentOpen()) return;
    if (eventDetails.reason === 'escape-key' && (!closeSheetOnEsc || hasSpotlightIn(popupRef.current))) {
      // Lets Escape through: the page's own handler closes this sheet, or the spotlight inside it.
      eventDetails.cancel();
      eventDetails.allowPropagation();
      return;
    }

    if (eventDetails.reason === 'outside-press') {
      if (isDropdownPress() || dialoger.getState().dialogs.some((dialog) => dialog.open)) return;

      // A button that toggles this sheet closes it with its own click: closing here makes that click reopen it
      const target = eventDetails.event?.target;
      if (target instanceof Element && target.closest(`[data-toggles-sheet="${id}"]`)) return;
    }

    close();
  };

  return (
    <Sheet
      open={open}
      onOpenChange={handleOpenChange}
      onOpenChangeComplete={(isOpen) => !isOpen && !keepMounted && sheeter.getState().drop(id)}
      modal={modal}
      // Also keeps a non-modal popup open when focus leaves it
      disablePointerDismissal={pinned || sheet.disablePointerDismissal}
    >
      <SheetContent
        ref={popupRef}
        id={id}
        side={side}
        overlay={modal === true}
        keepMounted={keepMounted}
        className={cn('items-start', className)}
        initialFocus={() => touchInitialFocus(popupRef)}
        finalFocus={() => finalFocusFor(triggerRef, id)}
        // `wrapTab` keeps Tab in: Base UI's focus trap would hide the page beside the sheet.
        onKeyDown={pinned ? wrapTab : undefined}
      >
        {title && (
          <SheetHeader sticky className={cn(titleHidden && 'hidden')}>
            <SheetTitle className="title-line">{title}</SheetTitle>
            {titleAside}
          </SheetHeader>
        )}
        {description && <SheetDescription>{description}</SheetDescription>}
        <OverlayCloseContext value={{ close, back: close, surface: 'popup' }}>
          <ContentKeyTransition contentKey={contentKey}>{content}</ContentKeyTransition>
        </OverlayCloseContext>
      </SheetContent>
    </Sheet>
  );
}
