// review:unreviewed

import { Popover as PopoverPrimitive } from '@base-ui/react/popover';
import { useEffect, useLayoutEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { dropdowner, type InternalDropdown, removeIfCurrent } from '~/modules/common/dropdowner/dropdowner-store';
import { DropdownerContent } from '~/modules/common/dropdowner/surface';
import { useSwapFocus } from '~/modules/common/dropdowner/swap-focus';
import { touchInitialFocus } from '~/modules/common/overlay/trigger-focus';
import { DropdownMenu, DropdownMenuContent } from '~/modules/ui/dropdown-menu';
import { Popover, PopoverContent } from '~/modules/ui/popover';

// Outlasts positioning and the popup's enter animation; the scroll pin releases after this delay
const pinReleaseMs = 400;

/** Portaled content can jump the document scroll to the top across async frames while the popup sits at (0,0). */
function usePinScroll() {
  useLayoutEffect(() => {
    const scroller = document.scrollingElement ?? document.documentElement;
    const pinned = { top: scroller.scrollTop, left: scroller.scrollLeft };
    let released = false;

    const release = () => {
      if (released) return;
      released = true;
      window.removeEventListener('scroll', onScroll, true);
      for (const type of userScrollEvents) window.removeEventListener(type, release, true);
    };

    const onScroll = () => {
      if (released) return;
      if (scroller.scrollTop !== pinned.top || scroller.scrollLeft !== pinned.left) {
        scroller.scrollTo({ top: pinned.top, left: pinned.left, behavior: 'instant' });
      }
    };

    const userScrollEvents = ['wheel', 'touchmove', 'keydown'] as const;
    window.addEventListener('scroll', onScroll, true);
    for (const type of userScrollEvents) window.addEventListener(type, release, true);
    const timer = setTimeout(release, pinReleaseMs);

    return () => {
      clearTimeout(timer);
      release();
    };
  }, []);
}

function useCloseOnTriggerRemoval(trigger: HTMLElement) {
  useEffect(() => {
    const observer = new MutationObserver(() => {
      if (!document.body.contains(trigger)) dropdowner.getState().remove();
    });

    observer.observe(document.body, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [trigger]);
}

export function DropdownerDropdown({ dropdown }: { dropdown: InternalDropdown }) {
  const { t } = useTranslation();
  const { trigger } = dropdown;
  const popupRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);

  useSwapFocus({ dropdownKey: dropdown.key, content: dropdown.content, contentRef });

  // A confirmation opened straight from a button starts on its safe option, after Base UI has focused the menu: a menu takes no `initialFocus`
  useEffect(() => {
    if (dropdown.kind !== 'menu') return;
    const frame = requestAnimationFrame(() => contentRef.current?.querySelector<HTMLElement>('[data-autofocus]')?.focus({ preventScroll: true }));
    return () => cancelAnimationFrame(frame);
  }, [dropdown.key, dropdown.kind]);

  usePinScroll();
  useCloseOnTriggerRemoval(trigger);

  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen) removeIfCurrent(dropdown.key);
  };

  if (dropdown.kind === 'menu') {
    return (
      <DropdownMenu key={dropdown.key} open onOpenChange={handleOpenChange} modal={false}>
        <DropdownMenuContent
          anchor={trigger}
          align={dropdown.align}
          positionerClassName="z-301"
          className={dropdown.popupClassName}
          finalFocus={dropdown.triggerRef}
        >
          <DropdownerContent dropdown={dropdown} surface="menu">
            <div ref={contentRef}>{dropdown.content}</div>
          </DropdownerContent>
        </DropdownMenuContent>
      </DropdownMenu>
    );
  }

  return (
    <Popover key={dropdown.key} open onOpenChange={handleOpenChange} modal="trap-focus">
      <PopoverContent
        ref={popupRef}
        anchor={trigger}
        align={dropdown.align}
        positionerClassName="z-301"
        className="p-0"
        initialFocus={() => touchInitialFocus(popupRef)}
        finalFocus={dropdown.triggerRef}
        aria-label={dropdown.triggerLabel}
      >
        <DropdownerContent dropdown={dropdown} surface="popup">
          {dropdown.content}
        </DropdownerContent>
        {/* Base UI asks for a close under a focus trap: a touch screen reader leaves the popup through it */}
        <PopoverPrimitive.Close className="sr-only">{t('c:close')}</PopoverPrimitive.Close>
      </PopoverContent>
    </Popover>
  );
}
