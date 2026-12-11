// review status:unreviewed

import { dialoger, type InternalDialog } from '~/modules/common/dialoger/use-dialoger';
import { useDropdowner } from '~/modules/common/dropdowner/use-dropdowner';
import { OverlayCloseContext } from '~/modules/common/overlay-close';
import { finalFocusFor, useRemoveAfterExit } from '~/modules/common/overlay-store-helpers';
import { Drawer, DrawerContent, DrawerDescription, DrawerHeader, DrawerTitle } from '~/modules/ui/drawer';
import { cn } from '~/utils/cn';
import { isTouchInteraction } from '~/utils/input-modality';

export function DialogerDrawer({ dialog }: { dialog: InternalDialog }) {
  const { id, content, open, description, title, titleHidden, className } = dialog;

  const isDropdownOpen = useDropdowner((state) => !!state.dropdown);

  const { close: closeDialog, onOpenChangeComplete } = useRemoveAfterExit(
    () => dialoger.getState().hide(dialog.id),
    () => dialoger.getState().remove(dialog.id),
  );

  return (
    <Drawer
      open={open}
      disablePointerDismissal={isDropdownOpen}
      onOpenChange={() => {
        if (!dialog.keepOpen?.()) closeDialog();
      }}
      onOpenChangeComplete={onOpenChangeComplete}
    >
      {/* On touch, `finalFocus` keeps Base UI's default, like the sheeter's drawer */}
      <DrawerContent
        id={String(id)}
        data-overlay="dialog"
        className={className}
        finalFocus={() => isTouchInteraction() || finalFocusFor(dialog.triggerRef, String(id))}
      >
        {/* Above a row group, the description alone heads the sheet and the title stays for screen readers */}
        {title && (
          <DrawerHeader
            sticky
            className={cn(description && 'group-has-data-[slot=drawer-row-group]/drawer-content:sr-only', titleHidden && 'hidden')}
          >
            <DrawerTitle className="h-6 min-w-0 truncate leading-6">{title}</DrawerTitle>
          </DrawerHeader>
        )}
        {description && (
          <DrawerDescription className="group-has-data-[slot=drawer-row-group]/drawer-content:text-foreground pb-6 group-has-data-[slot=drawer-row-group]/drawer-content:pt-4 group-has-data-[slot=drawer-row-group]/drawer-content:text-balance">
            {description}
          </DrawerDescription>
        )}
        <div className="px-3 pb-3">
          <OverlayCloseContext.Provider value={{ close: closeDialog, back: closeDialog, drawer: true }}>{content}</OverlayCloseContext.Provider>
        </div>
      </DrawerContent>
    </Drawer>
  );
}
