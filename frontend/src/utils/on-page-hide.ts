// review:reviewed by:flipvanhaaren (2026-12-12, 52bdcafc)

/** Calls `flush` when the browser tab hides and when the page unloads: a reload fires only `pagehide`. */
export function onPageHide(flush: () => void, { first = false } = {}): () => void {
  if (typeof document === 'undefined') return () => {};

  const handleVisibilityChange = () => {
    if (document.visibilityState === 'hidden') flush();
  };
  // A capturing listener on the window runs before any listener on the document or bubbling on the window.
  const target = first ? window : document;
  target.addEventListener('visibilitychange', handleVisibilityChange, first);
  window.addEventListener('pagehide', flush, first);

  return () => {
    target.removeEventListener('visibilitychange', handleVisibilityChange, first);
    window.removeEventListener('pagehide', flush, first);
  };
}
