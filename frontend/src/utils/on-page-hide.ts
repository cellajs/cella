/**
 * Calls `flush` when the tab is hidden and when the page unloads (a reload fires only `pagehide`): the last moments a
 * pending write can still commit. `first` runs it ahead of every flush without it. Returns the unsubscribe.
 */
export function onPageHide(flush: () => void, { first = false } = {}): () => void {
  if (typeof document === 'undefined') return () => {};

  const handleVisibilityChange = () => {
    if (document.visibilityState === 'hidden') flush();
  };
  // Captured at the window, which both events reach before a listener on the document or a bubbling one on the window
  const target = first ? window : document;
  target.addEventListener('visibilitychange', handleVisibilityChange, first);
  window.addEventListener('pagehide', flush, first);

  return () => {
    target.removeEventListener('visibilitychange', handleVisibilityChange, first);
    window.removeEventListener('pagehide', flush, first);
  };
}
