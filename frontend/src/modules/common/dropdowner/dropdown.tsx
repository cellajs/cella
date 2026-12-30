// review:unreviewed

import { Popover as PopoverPrimitive } from '@base-ui/react/popover';
import { type KeyboardEvent, useEffect, useLayoutEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { dropdowner, type InternalDropdown } from '~/modules/common/dropdowner/dropdowner-store';
import { useSwapFocus } from '~/modules/common/dropdowner/swap-focus';
import { OverlayCloseContext } from '~/modules/common/overlay/overlay-close';
import type { OverlayCloseDetails } from '~/modules/common/overlay/store-helpers';
import { finalFocusFor, touchInitialFocus } from '~/modules/common/overlay/trigger-focus';
import { DropdownMenu, DropdownMenuContent } from '~/modules/ui/dropdown-menu';
import { Popover, PopoverContent } from '~/modules/ui/popover';
import { cn } from '~/utils/cn';
import { isHoverContentOpen } from '~/utils/is-hover-content-open';

// Ms the scroll stays pinned: longer than positioning and the popup's enter.
const pinReleaseMs = 400;

export function DropdownerDropdown({ dropdown }: { dropdown: InternalDropdown }) {
  const { key, id, open, kind, align, popupClassName, content, history, trigger, triggerRef, triggerLabel } = dropdown;

  const popupRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);

  const { t } = useTranslation();

  useSwapFocus({ dropdownKey: key, content, contentRef });

  // A menu takes no `initialFocus`: focus moves to the safe option a frame after Base UI focuses the menu.
  useEffect(() => {
    if (kind !== 'menu') return;
    const frame = requestAnimationFrame(() => contentRef.current?.querySelector<HTMLElement>('[data-autofocus]')?.focus({ preventScroll: true }));
    return () => cancelAnimationFrame(frame);
  }, [kind]);

  usePinScroll();
  useCloseOnTriggerRemoval(id, trigger);

  const close = () => dropdowner.getState().remove(id);
  const back = () => dropdowner.getState().back();
  const canGoBack = history.length > 0;

  const handleOpenChange = (_nextOpen: boolean, eventDetails: OverlayCloseDetails) => {
    if (eventDetails.reason === 'escape-key' && isHoverContentOpen()) return;
    close();
  };
  // Tab closes the menu onto its trigger: the popup sits at the page's end, and Tab would go on from there.
  const handleMenuKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== 'Tab') return;
    event.preventDefault();
    trigger.focus();
    close();
    // Skips the exit, which would cover the next stop
    dropdowner.getState().drop(id);
  };
  const handleOpenChangeComplete = (isOpen: boolean) => !isOpen && dropdowner.getState().drop(id);

  if (kind === 'menu') {
    return (
      <DropdownMenu open={open} onOpenChange={handleOpenChange} onOpenChangeComplete={handleOpenChangeComplete} modal={false}>
        <DropdownMenuContent
          id={id}
          anchor={trigger}
          align={align}
          positionerClassName="z-301"
          className={popupClassName}
          finalFocus={() => finalFocusFor(triggerRef, id)}
          onKeyDown={handleMenuKeyDown}
          aria-label={triggerLabel}
        >
          <OverlayCloseContext value={{ close, back, surface: 'menu', canGoBack }}>
            <div ref={contentRef}>{content}</div>
          </OverlayCloseContext>
        </DropdownMenuContent>
      </DropdownMenu>
    );
  }

  return (
    <Popover open={open} onOpenChange={handleOpenChange} onOpenChangeComplete={handleOpenChangeComplete} modal="trap-focus">
      <PopoverContent
        ref={popupRef}
        id={id}
        anchor={trigger}
        align={align}
        positionerClassName="z-301"
        className={cn('p-0', popupClassName)}
        initialFocus={() => touchInitialFocus(popupRef)}
        finalFocus={() => finalFocusFor(triggerRef, id)}
        aria-label={triggerLabel}
      >
        <OverlayCloseContext value={{ close, back, surface: 'popup', canGoBack }}>{content}</OverlayCloseContext>
        {/* The way out for a touch screen reader, which the focus trap holds in the popup. */}
        <PopoverPrimitive.Close className="sr-only">{t('c:close')}</PopoverPrimitive.Close>
      </PopoverContent>
    </Popover>
  );
}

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

/** Skips the exit: without its trigger the popup has no place to fade out at. */
function useCloseOnTriggerRemoval(id: string, trigger: HTMLElement) {
  useEffect(() => {
    const observer = new MutationObserver(() => {
      if (document.body.contains(trigger)) return;
      dropdowner.getState().remove(id);
      dropdowner.getState().drop(id);
    });

    observer.observe(document.body, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [id, trigger]);
}
