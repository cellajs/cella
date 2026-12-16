// review:unreviewed

import { type ReactNode, type RefObject, useEffect, useLayoutEffect, useRef } from 'react';
import { dropdowner } from '~/modules/common/dropdowner/dropdowner-store';

const itemSelector = '[role^="menuitem"], button';

interface SwapFocusOptions {
  dropdownKey: number;
  content: ReactNode;
  contentRef: RefObject<HTMLElement | null>;
}

/** On `push`, focuses the new content's `[data-autofocus]` element; on `back`, the item that had focus before the push. */
export function useSwapFocus({ dropdownKey, content, contentRef }: SwapFocusOptions) {
  const swapRef = useRef<{ back: boolean } | null>(null);
  // Per push, the index of the item that had focus, for `back` to return to
  const focusTrailRef = useRef<number[]>([]);

  // The store changes before React commits: the listener still sees the content being swapped out
  useEffect(
    () =>
      dropdowner.subscribe((state, prev) => {
        const next = state.dropdowns.find((dropdown) => dropdown.key === dropdownKey);
        const before = prev.dropdowns.find((dropdown) => dropdown.key === dropdownKey);
        if (!next || !before || next.content === before.content) return;

        const current = contentRef.current;
        if (next.history.length > before.history.length && current) {
          focusTrailRef.current.push([...current.querySelectorAll(itemSelector)].indexOf(document.activeElement as Element));
        }
        swapRef.current = { back: next.history.length < before.history.length };
      }),
    [dropdownKey, contentRef],
  );

  useLayoutEffect(() => {
    const swap = swapRef.current;
    swapRef.current = null;
    const current = contentRef.current;
    if (!swap || !current) return;

    const target = swap.back
      ? current.querySelectorAll<HTMLElement>(itemSelector)[focusTrailRef.current.pop() ?? -1]
      : current.querySelector<HTMLElement>('[data-autofocus]');
    target?.focus({ preventScroll: true });
  }, [content, contentRef]);
}
