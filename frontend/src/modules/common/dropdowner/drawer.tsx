// review:unreviewed

import { useRef } from 'react';
import { useEventListener } from '~/hooks/use-event-listener';
import { dropdowner, type InternalDropdown } from '~/modules/common/dropdowner/dropdowner-store';
import { DropdownerContent } from '~/modules/common/dropdowner/surface';
import { useSwapFocus } from '~/modules/common/dropdowner/swap-focus';
import { Drawer, DrawerContent, DrawerLead, DrawerRowGroup, DrawerTitle, DrawerVirtualKeyboardProvider } from '~/modules/ui/drawer';

export function DropdownerDrawer({ dropdown }: { dropdown: InternalDropdown }) {
  const { id, content, triggerLabel, kind, lead, history } = dropdown;
  const contentRef = useRef<HTMLDivElement>(null);

  useSwapFocus({ dropdownKey: dropdown.key, content, contentRef });

  const closeDropdown = () => dropdowner.getState().remove();

  useEventListener('popstate', closeDropdown);

  return (
    <Drawer key={id} open onOpenChange={closeDropdown}>
      <DrawerVirtualKeyboardProvider>
        {/* While typing, a full height stops a filtering list from moving the search field */}
        <DrawerContent id={String(id)} data-overlay="dropdown" className="max-h-[70dvh] in-[.keyboard-open]:h-[calc(100%-1.25rem)]">
          {triggerLabel && <DrawerTitle className="sr-only">{triggerLabel}</DrawerTitle>}
          <DropdownerContent dropdown={dropdown} surface="drawer">
            <div ref={contentRef} className="flex flex-col gap-2 p-4 pb-[calc(1rem+var(--bottom-inset))]">
              {/* A pushed confirmation asks its own question about the item the lead names */}
              {lead && !history.length && <DrawerLead className="line-clamp-2">{lead}</DrawerLead>}
              {kind === 'menu' ? <DrawerRowGroup>{content}</DrawerRowGroup> : content}
            </div>
          </DropdownerContent>
        </DrawerContent>
      </DrawerVirtualKeyboardProvider>
    </Drawer>
  );
}
