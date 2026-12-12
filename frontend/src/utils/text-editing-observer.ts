// review:flipvanhaaren status:reviewed (2026-12-12, 1694cbab)

const isTextEditor = (element: Element | null) => {
  if (!(element instanceof HTMLElement)) return false;
  if (element instanceof HTMLTextAreaElement) return !element.readOnly && !element.disabled;
  return element.isContentEditable;
};

/**
 * Unpins sticky and fixed UI: a keyboard shrinks only the visual viewport, and panning brings pinned UI over the text.
 * Follows focus, not the keyboard: Android's back gesture closes the keyboard while the editor keeps focus.
 */
export const initTextEditingObserver = () => {
  let rafId = 0;

  const update = () => {
    rafId = 0;
    const touchDevice = window.matchMedia?.('(pointer: coarse)').matches ?? false;
    document.body.classList.toggle('text-editing', touchDevice && isTextEditor(document.activeElement));
  };

  document.addEventListener('focusin', update);
  // The next element gets focus after focusout: a frame later, a move between fields keeps the class.
  document.addEventListener('focusout', () => {
    if (!rafId) rafId = requestAnimationFrame(update);
  });
  update();
};
