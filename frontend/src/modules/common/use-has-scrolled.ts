// review:reviewed by:flipvanhaaren (2026-12-12, ee1a1140)

import { useEffect, useState } from 'react';

/** Wait in ms before listening starts. */
const listenDelay = 2000;

const scrollKeys = ['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '];

export const useHasScrolled = (enabled: boolean) => {
  const [hasScrolled, setHasScrolled] = useState(false);

  useEffect(() => {
    if (!enabled || hasScrolled) return;

    const handleScrollIntent = () => {
      setHasScrolled(true);
      cleanup();
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (scrollKeys.includes(event.key)) handleScrollIntent();
    };

    const cleanup = () => {
      document.removeEventListener('wheel', handleScrollIntent);
      document.removeEventListener('touchmove', handleScrollIntent);
      document.removeEventListener('keydown', handleKeyDown);
    };

    const startListening = () => {
      document.addEventListener('wheel', handleScrollIntent, { passive: true });
      document.addEventListener('touchmove', handleScrollIntent, { passive: true });
      document.addEventListener('keydown', handleKeyDown, { passive: true });
    };

    const timer = setTimeout(startListening, listenDelay);

    return () => {
      clearTimeout(timer);
      cleanup();
    };
  }, [enabled, hasScrolled]);

  return hasScrolled;
};
