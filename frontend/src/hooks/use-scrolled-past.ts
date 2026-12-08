import { useSyncExternalStore } from 'react';

const subscribeToScroll = (onChange: () => void) => {
  window.addEventListener('scroll', onChange, { passive: true });
  return () => window.removeEventListener('scroll', onChange);
};

const subscribeToNothing = () => () => {};

/** True while the window is scrolled past `offset` px. */
export const useScrolledPast = (offset: number, enabled = true) =>
  useSyncExternalStore(enabled ? subscribeToScroll : subscribeToNothing, () => enabled && window.scrollY > offset);
