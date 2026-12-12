// review:flipvanhaaren status:reviewed (2026-12-12, 21ccb900)

/** Tracks touch and pen input per gesture: focusing a text field after a tap opens the on-screen keyboard. */

let touch: boolean | null = null;

export const isTouchInteraction = () => touch ?? window.matchMedia?.('(pointer: coarse)').matches ?? false;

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
