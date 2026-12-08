import { useDropdowner } from '~/modules/common/dropdowner/use-dropdowner';
import { finalFocusFor } from '~/modules/common/overlay-store-helpers';
import { ContentKeyTransition } from '~/modules/common/sheeter/content-key-transition';
import { type InternalSheet, sheeter } from '~/modules/common/sheeter/use-sheeter';
import { Drawer, DrawerContent, DrawerDescription, DrawerHeader, DrawerTitle } from '~/modules/ui/drawer';
import { isTouchInteraction } from '~/utils/input-modality';

const sideToSwipeDirection = { top: 'up', bottom: 'down', left: 'left', right: 'right' } as const;

export function SheeterDrawer({ sheet, onExited }: { sheet: InternalSheet; onExited?: () => void }) {
  const { id, side, title, titleContent = title, description, open = true } = sheet;

  const isDropdownOpen = useDropdowner((state) => !!state.dropdown);

  return (
    <Drawer
      modal
      open={open}
      disablePointerDismissal={isDropdownOpen}
      swipeDirection={sideToSwipeDirection[side]}
      onOpenChange={() => sheeter.getState().remove(sheet.id)}
      onOpenChangeComplete={(isOpen) => !isOpen && onExited?.()}
    >
      {/* Touch keeps Base UI's default: focusing a trigger out of view would scroll the page under the finger */}
      <DrawerContent
        id={String(id)}
        className={sheet.className}
        keepMounted={sheet.keepMounted}
        finalFocus={() => isTouchInteraction() || finalFocusFor(sheet.triggerRef, String(id))}
      >
        {/* p-3 and px-3 match the `container` inset of the content below */}
        {title && (
          <DrawerHeader sticky closeButton={side === 'left' || side === 'right'} className={sheet.headerClassName}>
            {/* Matches the sheet title: a tile taller than the line shows whole, and a long title clips at the side */}
            <DrawerTitle className="h-6 min-w-0 overflow-x-clip leading-6 text-ellipsis whitespace-nowrap">{titleContent}</DrawerTitle>
            {sheet.titleAside}
          </DrawerHeader>
        )}
        {description && <DrawerDescription>{description}</DrawerDescription>}
        <ContentKeyTransition contentKey={sheet.contentKey}>{sheet.content}</ContentKeyTransition>
      </DrawerContent>
    </Drawer>
  );
}
