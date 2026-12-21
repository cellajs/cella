// review:reviewed by:flipvanhaaren (2026-12-12, 21ccb900)

let touch: boolean | null = null;

/** True when the last gesture used touch or pen (or coarse pointer before first input). */
export const isTouchInteraction = () => touch ?? window.matchMedia('(pointer: coarse)').matches;

/** Call once at boot, before the first input. */
export const initInputModality = () => {
  const options = { capture: true, passive: true };
  window.addEventListener(
    'pointerdown',
    (event) => {
      touch = event.pointerType === 'touch' || event.pointerType === 'pen';
    },
    options,
  );
  window.addEventListener(
    'keydown',
    () => {
      touch = false;
    },
    options,
  );
};
