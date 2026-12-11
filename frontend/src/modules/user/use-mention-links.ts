// review status:unreviewed

import { type RefObject, useEffect, useEffectEvent } from 'react';
import { useOpenUserSheet } from '~/modules/user/use-open-user-sheet';

/** Links mentions to their user's sheet; pass the element's `html` to mark the mentions a later render adds. */
export function useMentionLinks(ref: RefObject<HTMLElement | null>, html: string) {
  const openUserSheet = useOpenUserSheet();
  const openSheet = useEffectEvent((userId: string) => openUserSheet?.(userId));
  const linksMentions = !!openUserSheet;

  useEffect(() => {
    const element = ref.current;
    if (!element || !html || !linksMentions) return;

    for (const mention of element.querySelectorAll<HTMLElement>('[data-mention-id]')) {
      mention.setAttribute('role', 'link');
      mention.tabIndex = 0;
      mention.classList.add('focus-effect');
    }

    // Delegated: mentions are plain HTML. Stopping the event keeps the surrounding card or preview from acting.
    const open = (event: MouseEvent | KeyboardEvent) => {
      if (event instanceof KeyboardEvent && event.key !== 'Enter') return;
      const mention = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-mention-id]') : null;
      const userId = mention?.dataset.mentionId;
      if (!userId || !element.contains(mention)) return;
      event.preventDefault();
      event.stopPropagation();
      openSheet(userId);
    };

    element.addEventListener('click', open);
    element.addEventListener('keydown', open);
    return () => {
      element.removeEventListener('click', open);
      element.removeEventListener('keydown', open);
    };
  }, [ref, html, linksMentions]);
}
