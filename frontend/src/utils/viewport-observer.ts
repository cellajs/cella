// review:flipvanhaaren status:reviewed (2026-12-12, e9aaf119)

/** A smaller occlusion is toolbar animation lag: fixed UI follows the browser's toolbars by itself. */
const minKeyboardPx = 100;

export const initViewportObserver = () => {
  const viewport = window.visualViewport;
  if (!viewport) return;

  let rafId = 0;
  let keyboardOpen = false;

  const measure = () => {
    // Pinch zoom also shrinks the visual viewport and would read as a keyboard.
    if (viewport.scale > 1.01) return false;
    // Ignores `offsetTop`, which scrolling raises under an open keyboard by panning the visual viewport.
    return window.innerHeight - viewport.height >= minKeyboardPx;
  };

  const update = () => {
    rafId = 0;
    const open = measure();
    // Writes only on a change: while the iOS keyboard moves, a class write per frame would restyle everything.
    if (open === keyboardOpen) return;
    keyboardOpen = open;
    document.body.classList.toggle('keyboard-open', open);
  };

  const schedule = () => {
    if (!rafId) rafId = requestAnimationFrame(update);
  };

  viewport.addEventListener('resize', schedule);
  viewport.addEventListener('scroll', schedule);
  // innerHeight can change on its own event, after the visual viewport has gone quiet
  window.addEventListener('resize', schedule);
  window.addEventListener('orientationchange', schedule);
  // After a bfcache restore or a tab switch the keyboard can be gone without a resize.
  window.addEventListener('pageshow', schedule);
  document.addEventListener('visibilitychange', schedule);
  schedule();
};
