import { useEffect, useState } from 'react';

interface UseHasScrolledOptions {
  /** Delay in ms before listening starts. */
  delay?: number;
  immediate?: boolean;
}

const scrollKeys = ['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '];

export const useHasScrolled = ({ delay = 2000, immediate }: UseHasScrolledOptions = {}) => {
  const [hasScrolled, setHasScrolled] = useState(false);

  useEffect(() => {
    if (hasScrolled) return;

    let timer: ReturnType<typeof setTimeout> | null = null;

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

    if (immediate) startListening();
    else timer = setTimeout(startListening, delay);

    return () => {
      if (timer) clearTimeout(timer);
      cleanup();
    };
  }, [delay, immediate, hasScrolled]);

  return hasScrolled;
};
