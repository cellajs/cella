import { type KeyboardEvent, useRef } from 'react';
import { dialoger } from '~/modules/common/dialoger/use-dialoger';
import { isDropdownOpen } from '~/modules/common/dropdowner/use-dropdowner';
import { finalFocusFor, type OverlayCloseDetails, touchInitialFocus } from '~/modules/common/overlay-store-helpers';
import { ContentKeyTransition } from '~/modules/common/sheeter/content-key-transition';
import { type InternalSheet, navSheetId, sheeter } from '~/modules/common/sheeter/use-sheeter';
import { uploader } from '~/modules/common/uploader/use-uploader';
import { useNavigationStore } from '~/modules/navigation/navigation-store';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '~/modules/ui/sheet';
import { cn } from '~/utils/cn';
import { isHoverContentOpen } from '~/utils/is-hover-content-open';

const tabbableSelector =
  'a[href], button:not(:disabled), input:not(:disabled):not([type="hidden"]), select:not(:disabled), textarea:not(:disabled), [tabindex], [contenteditable="true"]';

/** Wraps Tab from either end of the popup's tabbable elements to the other end, like a modal focus trap. */
function wrapTab(event: KeyboardEvent<HTMLElement>) {
  const popup = event.currentTarget;
  // A popover portaled out of the sheet handles its own Tab
  if (event.key !== 'Tab' || event.defaultPrevented || !(event.target instanceof Node) || !popup.contains(event.target)) return;

  const tabbables = [...popup.querySelectorAll<HTMLElement>(tabbableSelector)].filter(
    (el) => el.tabIndex >= 0 && !el.closest('[inert]') && el.checkVisibility(),
  );
  const first = tabbables[0];
  const last = tabbables.at(-1);
  if (!first || !last) return;

  // Focus can sit on an untabbable element too, such as the sheet's focus target ahead of its first stop
  const isBefore = (el: Node) => !!(first.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_PRECEDING);
  const isAfter = (el: Node) => !!(last.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING);
  const target = event.target;
  const leavesStart = event.shiftKey && (target === first || isBefore(target));
  const leavesEnd = !event.shiftKey && (target === last || isAfter(target));
  if (!leavesStart && !leavesEnd) return;

  event.preventDefault();
  (leavesStart ? last : first).focus();
}

export function SheeterSheet({ sheet, onExited }: { sheet: InternalSheet; onExited?: () => void }) {
  const { id, modal, title, titleContent = title, description, closeSheetOnEsc = true } = sheet;

  const popupRef = useRef<HTMLDivElement>(null);

  // A pinned sheet keeps the page beside it usable: a modal popup would hide that page from assistive technology
  const isPinned = useNavigationStore((state) => state.keepNavOpen) && id === navSheetId;

  // The provider keeps the removed sheet rendered until it has slid out
  const closeSheet = () => {
    sheeter.getState().remove(sheet.id);

    // Closing the sheet also closes every open dialog
    const dialogs = dialoger.getState().dialogs.filter((dialog) => dialog.open);
    for (const dialog of dialogs) dialoger.getState().remove(dialog.id);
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
      // A press in a dropdown or a dialog keeps the sheet open; the uploader's dialog sits outside the dialoger
      if (isDropdownOpen() || uploader.getState().uploadData || dialoger.getState().dialogs.some((dialog) => dialog.open)) return;

      // The nav button's own click handler toggles the nav sheet; closing here makes it reopen
      if (sheet.id === navSheetId) {
        const target = eventDetails.event?.target;
        if (target instanceof Element && target.closest('#sidebar-nav, #bottom-bar-nav')) return;
      }
    }

    closeSheet();
  };

  return (
    <Sheet
      open={sheet.open}
      onOpenChange={handleOpenChange}
      onOpenChangeComplete={(isOpen) => !isOpen && onExited?.()}
      modal={isPinned ? false : modal}
      // Also keeps a non-modal popup open when focus leaves it
      disablePointerDismissal={isPinned || sheet.disablePointerDismissal}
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
        onKeyDown={isPinned ? wrapTab : undefined}
        autoScrollOnDrag={sheet.autoScrollOnDrag}
        keepMounted={sheet.keepMounted}
      >
        {title && (
          <SheetHeader sticky className={sheet.headerClassName}>
            {/* Clips only sideways: an avatar or a tile in the title stands taller than the line and shows whole */}
            <SheetTitle className="h-6 min-w-0 overflow-x-clip leading-6 text-ellipsis whitespace-nowrap">{titleContent}</SheetTitle>
            {sheet.titleAside}
          </SheetHeader>
        )}
        {description && <SheetDescription>{description}</SheetDescription>}
        <ContentKeyTransition contentKey={sheet.contentKey}>{sheet.content}</ContentKeyTransition>
      </SheetContent>
    </Sheet>
  );
}
