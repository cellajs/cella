// review:unreviewed

import { useRef } from 'react';
import { useBreakpointBelow } from '~/hooks/use-breakpoints';
import { dialoger, type InternalDialog } from '~/modules/common/dialoger/dialoger-store';
import { isDropdownOpen } from '~/modules/common/dropdowner/dropdowner-store';
import { OverlayCloseContext } from '~/modules/common/overlay/overlay-close';
import { sheetLayerOf } from '~/modules/common/overlay/sheet-layer';
import type { OverlayCloseDetails } from '~/modules/common/overlay/store-helpers';
import { finalFocusFor, touchInitialFocus } from '~/modules/common/overlay/trigger-focus';
import { searchDialogLayout } from '~/modules/common/search/search-dialog-bar';
import { useSpotlight } from '~/modules/common/spotlighter/spotlighter-store';
import { Dialog, DialogContent, DialogDescription, DialogHeader, type DialogPlacement, DialogTitle } from '~/modules/ui/dialog';
import { cn } from '~/utils/cn';
import { isHoverContentOpen } from '~/utils/is-hover-content-open';

export function DialogerDialog({ dialog }: { dialog: InternalDialog }) {
  const { id, open, description, title, layout, className, layer } = dialog;

  // A phone has no room beside the form: below `sm` the dialog ignores its container and fills the screen.
  const isMobile = useBreakpointBelow('sm');
  const container = isMobile ? undefined : dialog.container;
  const containerElement = isMobile ? undefined : dialog.containerElement;
  const inline = !!container;
  const isSearch = layout === 'search';
  const isDock = layout === 'dock';

  const placement: DialogPlacement = containerElement
    ? { type: 'inline', container: containerElement }
    : isDock
      ? { type: 'dock', layer }
      : { type: layout === 'page' ? 'scroll-outside' : 'center' };

  const close = () => dialoger.getState().remove(id);

  const handleOpenChange = (_nextOpen: boolean, eventDetails: OverlayCloseDetails) => {
    if (eventDetails.reason === 'escape-key' && isHoverContentOpen()) return;
    if (eventDetails.reason === 'outside-press' && (isDropdownOpen() || inline)) return;
    if (dialog.keepOpen?.()) return;
    close();
  };

  const popupRef = useRef<HTMLDivElement>(null);

  useSpotlight(`dialog-${id}`, open && !!container?.overlay, close, sheetLayerOf(containerElement));

  return (
    <Dialog
      open={open}
      onOpenChange={handleOpenChange}
      onOpenChangeComplete={(isOpen) => !isOpen && dialoger.getState().drop(id)}
      modal={inline ? 'trap-focus' : true}
    >
      <DialogContent
        ref={popupRef}
        id={String(id)}
        placement={placement}
        viewportClassName={isSearch ? searchDialogLayout.viewportClassName : undefined}
        className={cn(
          isSearch && ['shadow-floating border-0 p-0 sm:mb-4', searchDialogLayout.className],
          className,
          containerElement && (container?.overlay ? 'spotlight-lift' : 'z-40'),
        )}
        initialFocus={() => touchInitialFocus(popupRef)}
        finalFocus={() => finalFocusFor(dialog.triggerRef, String(id))}
      >
        {title && (
          // Inline, the page has no padding: top-4 keeps the stuck header off the window's edge
          <DialogHeader
            sticky
            closeButton={!isDock}
            className={cn(isDock && 'justify-center', (dialog.titleHidden || isSearch) && 'hidden', inline && 'sm:top-4')}
          >
            <DialogTitle className="h-6 min-w-0 truncate leading-6">{title}</DialogTitle>
          </DialogHeader>
        )}
        {description && <DialogDescription className={cn(isDock && 'text-center')}>{description}</DialogDescription>}
        <OverlayCloseContext value={{ close, back: close, surface: 'popup' }}>{dialog.content}</OverlayCloseContext>
      </DialogContent>
    </Dialog>
  );
}
