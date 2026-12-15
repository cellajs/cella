// review:unreviewed

import { isTouchInteraction } from '~/lib/input-modality';
import { useDropdowner } from '~/modules/common/dropdowner/dropdowner-store';
import { OverlayCloseContext } from '~/modules/common/overlay/overlay-close';
import { finalFocusFor } from '~/modules/common/overlay/trigger-focus';
import { ContentKeyTransition } from '~/modules/common/sheeter/content-key-transition';
import { type InternalSheet, sheeter } from '~/modules/common/sheeter/sheeter-store';
import { Drawer, DrawerContent, DrawerDescription, DrawerHeader, DrawerTitle } from '~/modules/ui/drawer';

const sideToSwipeDirection = { top: 'up', bottom: 'down', left: 'left', right: 'right' } as const;

export function SheeterDrawer({ sheet }: { sheet: InternalSheet }) {
  const { id, side, title, description, open } = sheet;

  const isDropdownOpen = useDropdowner((state) => !!state.dropdown);
  const closeSheet = () => sheeter.getState().remove(id);

  return (
    <Drawer
      modal
      open={open}
      disablePointerDismissal={isDropdownOpen}
      swipeDirection={sideToSwipeDirection[side]}
      onOpenChange={closeSheet}
      onOpenChangeComplete={(isOpen) => !isOpen && sheeter.getState().drop(id)}
    >
      {/* Touch keeps Base UI's default: focusing a trigger out of view would scroll the page under the finger */}
      <DrawerContent
        id={String(id)}
        className={sheet.className}
        finalFocus={() => isTouchInteraction() || finalFocusFor(sheet.triggerRef, String(id))}
      >
        {/* p-3 and px-3 match the `container` inset of the content below */}
        {title && (
          <DrawerHeader sticky className={sheet.titleHidden ? 'hidden' : undefined}>
            {/* Matches the sheet title: a tile taller than the line shows whole, and a long title clips at the side */}
            <DrawerTitle className="h-6 min-w-0 overflow-x-clip leading-6 text-ellipsis whitespace-nowrap">{title}</DrawerTitle>
            {sheet.titleAside}
          </DrawerHeader>
        )}
        {description && <DrawerDescription>{description}</DrawerDescription>}
        <OverlayCloseContext value={{ close: closeSheet, back: closeSheet, surface: 'drawer' }}>
          <ContentKeyTransition contentKey={sheet.contentKey}>{sheet.content}</ContentKeyTransition>
        </OverlayCloseContext>
      </DrawerContent>
    </Drawer>
  );
}
