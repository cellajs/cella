// review:reviewed by:flipvanhaaren (2026-12-12, 28e34c95)

import { useSyncExternalStore } from 'react';
import { isProgrammaticScroll } from '~/hooks/scroll-spy';
import { scrollTopOf } from '~/utils/scroll-parent';

const hideThreshold = 10; // Downward travel that hides
const showThreshold = 64; // Upward travel that shows again, high enough to ignore a finger settling
/** Px from the top within which the buttons always show; the floating action's label expands at the same offset. */
export const topZone = 8;
const maxGestureDelta = 150; // Larger single-frame jumps are hash jumps/restorations, not finger scrolls
const minVisibleMs = 800; // Grace period after showing before a down-scroll may hide again
const resetCooldownMs = 500; // Swallows layout-driven scroll jank after a reset, e.g. a drawer closing
const initialCooldownMs = 500; // Keeps a restored scroll position from hiding the buttons on mount

const heightOf = (scroller: HTMLElement | Window) =>
  scroller instanceof HTMLElement ? scroller.scrollHeight : document.documentElement.scrollHeight;

/**
 * Calls `onFrame` once a frame while `scroller` scrolls, with the signed travel since the scroll last turned: negative is up.
 * A programmatic scroll or a jump over `maxGestureDelta` starts the travel over. `byGesture` is false for a frame the layout
 * scrolled, which keeps the travel. Returns the stop.
 */
export function watchScrollTravel(scroller: HTMLElement | Window, onFrame: (travel: number, byGesture: boolean, resetTravel: () => void) => void) {
  let lastTop = scrollTopOf(scroller);
  let lastHeight = heightOf(scroller);
  let travel = 0;
  let frame = 0;
  const resetTravel = () => {
    travel = 0;
  };

  const update = () => {
    frame = 0;
    const top = scrollTopOf(scroller);
    const height = heightOf(scroller);
    const delta = top - lastTop;
    // A height change scrolls by anchoring, not by gesture. Travel stays: a virtual list measures rows mid-scroll.
    const byGesture = height === lastHeight;
    lastTop = top;
    lastHeight = height;
    if (isProgrammaticScroll() || (byGesture && Math.abs(delta) > maxGestureDelta)) travel = 0;
    else if (byGesture && delta) travel = Math.sign(delta) === Math.sign(travel) ? travel + delta : delta;
    onFrame(travel, byGesture, resetTravel);
  };

  const onScroll = () => {
    if (!frame) frame = requestAnimationFrame(update);
  };
  scroller.addEventListener('scroll', onScroll, { passive: true });
  return () => {
    cancelAnimationFrame(frame);
    scroller.removeEventListener('scroll', onScroll);
  };
}

let visible = true;
let shownAt = 0;
let cooldownUntil = 0;
let stopTracking = () => {};
const listeners = new Set<() => void>();

const setVisible = (next: boolean) => {
  if (next === visible) return;
  visible = next;
  for (const listener of listeners) listener();
};

const show = () => {
  shownAt = Date.now();
  setVisible(true);
};

const onTravel = (travel: number, byGesture: boolean, resetTravel: () => void) => {
  const isAtTop = window.scrollY <= topZone;
  // Before the returns: a jump to the top also shows the buttons
  if (isAtTop && !visible) show();
  if (!byGesture) return;
  if (Date.now() < cooldownUntil) return resetTravel();

  // Never hides at the top, where iOS springing back from an overscroll travels down
  if (travel < -showThreshold) show();
  else if (travel > hideThreshold && !isAtTop && Date.now() - shownAt > minVisibleMs) setVisible(false);
};

/** The first subscriber starts the one window scroll listener, the last stops it. */
const subscribe = (listener: () => void) => {
  if (!listeners.size) {
    visible = true;
    cooldownUntil = Date.now() + initialCooldownMs;
    stopTracking = watchScrollTravel(window, onTravel);
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (!listeners.size) stopTracking();
  };
};

const subscribeToNothing = () => () => {};

const getVisible = () => visible;

/** Shows the buttons of every caller and ignores scrolling for `resetCooldownMs`. */
export const resetScrollVisibility = () => {
  cooldownUntil = Date.now() + resetCooldownMs;
  show();
};

/** Visible on window scroll up, hidden on scroll down; every caller shares one state. */
export const useScrollVisibility = (enabled = true) => {
  const isVisible = useSyncExternalStore(enabled ? subscribe : subscribeToNothing, getVisible);
  return !enabled || isVisible;
};
