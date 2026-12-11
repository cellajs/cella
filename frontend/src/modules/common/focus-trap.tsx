// review status:unreviewed

import { type CSSProperties, type FocusEventHandler, type KeyboardEvent, type ReactNode, useEffect, useRef } from 'react';
import { useEventListener } from '~/hooks/use-event-listener';
import { isTouchInteraction } from '~/utils/input-modality';

const candidateSelector = 'a[href], button, textarea, input, select, [tabindex], [contenteditable="true"]';

const guardStyle: CSSProperties = {
  position: 'absolute',
  overflow: 'hidden',
  width: 1,
  height: 1,
  padding: 0,
  margin: -1,
  border: 0,
  clip: 'rect(0, 0, 0, 0)',
  whiteSpace: 'nowrap',
};

/** The DOM `tabIndex` property decides what is focusable. */
function getFocusableElements(container: HTMLElement): HTMLElement[] {
  const candidates = container.querySelectorAll<HTMLElement>(candidateSelector);
  return Array.from(candidates).filter(
    (element) =>
      element.tabIndex >= 0 &&
      !element.closest('[aria-hidden="true"]') &&
      element.getAttribute('data-exclude-from-focus-trap') !== 'true' &&
      !element.hasAttribute('data-focus-guard'),
  );
}

function FocusGuard({ onFocus }: { onFocus: FocusEventHandler }) {
  // biome-ignore lint/a11y/noNoninteractiveTabindex: sentinel guard must be tabbable so a Tab/Shift+Tab off the trap edge moves focus here and can be redirected back inside
  return <span tabIndex={0} onFocus={onFocus} aria-hidden data-focus-guard="" style={guardStyle} />;
}

interface FocusTrapProps {
  children: ReactNode;
  active?: boolean;
  /**
   * Focus moves in on activation (to the first element, or the trap itself after touch), focus that escapes by click
   * or script comes back, and focus returns to where it was on deactivation. Otherwise only Tab wraps.
   */
  strict?: boolean;
}

export function FocusTrap({ children, active = true, strict }: FocusTrapProps) {
  const trapRef = useRef<HTMLDivElement>(null);
  const previousFocusRef = useRef<HTMLElement>(null);

  useEffect(() => {
    const trap = trapRef.current;
    if (!active || !strict || !trap) return;

    if (document.activeElement instanceof HTMLElement) previousFocusRef.current = document.activeElement;

    queueMicrotask(() => {
      if (trap.contains(document.activeElement) && document.activeElement !== trap) return;
      // A `data-autofocus` element wins, so a confirmation can start on its safe option.
      const preferred = trap.querySelector<HTMLElement>('[data-autofocus]');
      // After touch the first element may be a text field, whose focus opens the on-screen keyboard.
      const first = isTouchInteraction() ? trap : getFocusableElements(trap)[0];
      // preventScroll: portaled content may still sit at (0,0), where focus would jump the page to the top
      (preferred ?? first ?? trap).focus({ preventScroll: true });
    });

    return () => {
      const element = previousFocusRef.current;
      if (element?.isConnected) queueMicrotask(() => element.focus({ preventScroll: true }));
      previousFocusRef.current = null;
    };
  }, [active]);

  useEventListener(
    'focusin',
    (event) => {
      const trap = trapRef.current;
      const target = event.target;
      if (!trap || !(target instanceof Element) || trap.contains(target) || target.hasAttribute('data-focus-guard')) return;
      const focusable = getFocusableElements(trap);
      // preventScroll: the redirect is involuntary and must not scroll off-screen content into view
      (focusable[0] ?? trap).focus({ preventScroll: true });
    },
    { enabled: active && !!strict },
  );

  const preventEmptyTab = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Tab' && getFocusableElements(event.currentTarget).length === 0) event.preventDefault();
  };

  // Focus from inside the trap wraps to the opposite edge; focus from outside goes to the guard's own edge
  const focusFromGuard = (relatedTarget: EventTarget | null, guard: 'before' | 'after') => {
    const trap = trapRef.current;
    if (!trap) return;
    const cameFromInside = relatedTarget instanceof Node && trap.contains(relatedTarget);
    const focusable = getFocusableElements(trap);
    const first = focusable[0] ?? trap;
    const last = focusable.at(-1) ?? trap;
    if (guard === 'before') (cameFromInside ? last : first).focus();
    else (cameFromInside ? first : last).focus();
  };

  return (
    <div ref={trapRef} tabIndex={-1} onKeyDown={active ? preventEmptyTab : undefined}>
      {active && <FocusGuard onFocus={(event) => focusFromGuard(event.relatedTarget, 'before')} />}
      {children}
      {active && <FocusGuard onFocus={(event) => focusFromGuard(event.relatedTarget, 'after')} />}
    </div>
  );
}
