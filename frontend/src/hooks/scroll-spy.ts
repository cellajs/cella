// review:reviewed by:flipvanhaaren (2026-12-12, d6e0834b)

import type { MouseEvent } from 'react';
import { isModifiedClick } from '~/utils/is-modified-click';
import { getScrollParent, scrollTopOf, viewportTopOf } from '~/utils/scroll-parent';

/** Keeps the router's hash scroll, which runs on a load or history step, off the section anchors. */
export const spyPrefix = 'spy-';

/** The DOM id of a section's anchor. */
export const spyAnchorId = (id: string) => `${spyPrefix}${id}`;

const spyAnchor = (id: string) => document.getElementById(spyAnchorId(id));
/** Px from the top within which the topmost section is current and the hash is dropped. */
const topThreshold = 64;
const maxPendingFrames = 60; // ~1s at 60fps

const sections = new Map<string, number>(); // sectionId → intersection ratio
let observer: IntersectionObserver | null = null;
let currentSection = '';
// Set from a scroll the store starts until that scroll ends; blocks hash writes and section updates
let programmaticScroll = false;
let stopScrollEndWait = () => {};
let stopSettleWait = () => {};
let initTime = 0;
let pendingScrollTarget: string | null = null;
let savedSection = ''; // Cleared in a microtask: only an effect re-run on the same page restores the section
let registeredPath = ''; // The sections' page: `location` already names the next one when they unregister
// Section of the last programmatic scroll; stays current until a user scroll, even short of the trigger line
let pinnedSection = '';
let topWatchTarget: HTMLElement | Window | null = null;
let topWatchFrame = 0;
let pendingFrameAttempts = 0;

const listeners = new Set<() => void>();
const notify = () => {
  for (const listener of listeners) listener();
};

/** Bypasses React to keep scrolling smooth. */
const markActiveLinks = () => {
  for (const element of document.querySelectorAll<HTMLElement>('[data-spy-active]')) delete element.dataset.spyActive;
  if (currentSection) {
    const sectionLinks = document.querySelectorAll<HTMLElement>(`[data-spy-link="${CSS.escape(currentSection)}"]`);
    for (const element of sectionLinks) element.dataset.spyActive = '';
  }
};

export const subscribeSection = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export const getSection = () => currentSection;

const canWriteHash = () => !programmaticScroll && initTime && Date.now() - initTime > 300;

export const isProgrammaticScroll = () => programmaticScroll;

/**
 * Calls `done` at the scroller's `scrollend`, or after 150 ms without a scroll event: Safari before 26.2 sends no `scrollend`,
 * and a scroll that stopped before the call sends none either. Returns the cancel.
 */
const onScrollEnd = (scroller: HTMLElement | Window, done: () => void) => {
  let timer = 0;
  const stop = () => {
    clearTimeout(timer);
    scroller.removeEventListener('scroll', wait);
    scroller.removeEventListener('scrollend', finish);
  };
  const finish = () => {
    stop();
    done();
  };
  const wait = () => {
    clearTimeout(timer);
    timer = window.setTimeout(finish, 150);
  };
  scroller.addEventListener('scroll', wait, { passive: true });
  scroller.addEventListener('scrollend', finish);
  wait();
  return stop;
};

const isAtTop = () => scrollTopOf(topWatchTarget ?? window) <= topThreshold;

/** Skips the router's patched `replaceState`, whose route load scrolls a hash-less URL to the top. */
const replaceUrl = (url: string) => History.prototype.replaceState.call(history, history.state, '', url);

const clearHash = () => {
  if (!location.hash) return;
  replaceUrl(location.pathname + location.search);
};

/** Drops the hash near the top, so a reload returns to the top. */
const writeHash = (id: string) => {
  if (!canWriteHash()) return;
  if (isAtTop()) clearHash();
  else if (location.hash !== `#${id}`) replaceUrl(`#${id}`);
};

/** Also clears the hash at the top: the observer misses the final stretch back up. */
const handleScroll = () => {
  if (!isProgrammaticScroll()) pinnedSection = '';
  if (topWatchFrame) return;
  topWatchFrame = requestAnimationFrame(() => {
    topWatchFrame = 0;
    if (isProgrammaticScroll() || !canWriteHash() || !isAtTop()) return;
    clearHash();
  });
};

const watchScroller = () => {
  const anchor = [...sections.keys()].map(spyAnchor).find((element) => element !== null);
  const next = anchor ? getScrollParent(anchor) : window;
  if (next === topWatchTarget) return;

  topWatchTarget?.removeEventListener('scroll', handleScroll);
  topWatchTarget = next;
  topWatchTarget.addEventListener('scroll', handleScroll, { passive: true });
};

const unwatchScroller = () => {
  topWatchTarget?.removeEventListener('scroll', handleScroll);
  topWatchTarget = null;
  cancelAnimationFrame(topWatchFrame);
  topWatchFrame = 0;
};

/** Re-evaluates the section: the observer's reports were skipped during the scroll, and none may follow. */
const endProgrammaticScroll = () => {
  stopScrollEndWait();
  programmaticScroll = false;
  const best = getBestSection();
  if (best && best !== currentSection) {
    currentSection = best;
    markActiveLinks();
    notify();
  }
};

/** Input that hands the scroll back to the person during an arrival hold. */
const personInputs = ['wheel', 'touchstart', 'keydown', 'pointerdown'] as const;
/** The longest an arrival's hash target is held in view. */
const arrivalHoldMs = 2000;
let releaseArrivalHold = () => {};

/** Scrolls to an arrival's hash target, and again each time content renders around it, until input or `arrivalHoldMs`. */
const holdArrivalTarget = (id: string) => {
  releaseArrivalHold();
  const anchor = spyAnchor(id);
  if (!anchor) return;

  // An unregister leaves the hold alone: a strict-mode remount unregisters and restores the section at once
  const place = () => {
    if (!anchor.isConnected) return release();
    anchor.scrollIntoView({ behavior: 'instant' });
  };
  // A section that renders above the target grows one of the target's ancestors
  const resizes = new ResizeObserver(place);
  for (let element = anchor.parentElement; element; element = element.parentElement) resizes.observe(element);
  const inputs = new AbortController();
  const release = () => {
    resizes.disconnect();
    inputs.abort();
    clearTimeout(timer);
    releaseArrivalHold = () => {};
    endProgrammaticScroll();
  };
  for (const type of personInputs) window.addEventListener(type, release, { capture: true, passive: true, signal: inputs.signal });
  const timer = window.setTimeout(release, arrivalHoldMs);
  releaseArrivalHold = release;
  programmaticScroll = true;
  requestAnimationFrame(place);
};

const getBestSection = (): string | null => {
  const visible = [...sections.entries()].filter(([, ratio]) => ratio > 0);
  if (!visible.length) return null;
  if (pinnedSection && visible.some(([id]) => id === pinnedSection)) return pinnedSection;

  const triggerY = window.innerHeight * 0.25;

  // All rendered anchors count: after a long scroll the current section's anchor sits above the viewport
  const withPositions = [...sections.keys()]
    .flatMap((id) => {
      const element = spyAnchor(id);
      return element?.getClientRects().length ? [{ id, top: element.getBoundingClientRect().top }] : [];
    })
    .sort((a, b) => a.top - b.top);

  // Nothing is scrolled to yet, even when a short intro puts later anchors past the trigger
  if (isAtTop()) return withPositions[0].id;

  const pastTrigger = withPositions.filter(({ top }) => top <= triggerY);
  if (pastTrigger.length) return pastTrigger[pastTrigger.length - 1].id;

  return withPositions[0].id;
};

const rebuild = () => {
  observer?.disconnect();
  if (!sections.size) {
    observer = null;
    unwatchScroller();
    return;
  }

  observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) sections.set(entry.target.id.replace(spyPrefix, ''), entry.intersectionRatio);

      // Skip section updates during programmatic scroll to prevent indicator jank
      if (isProgrammaticScroll()) return;

      const best = getBestSection();
      if (best && best !== currentSection) {
        currentSection = best;
        markActiveLinks();

        writeHash(best);

        stopSettleWait();
        stopSettleWait = onScrollEnd(topWatchTarget ?? window, notify);
      }
    },
    { threshold: [0, 0.25, 0.5, 0.75, 1] },
  );

  for (const id of sections.keys()) {
    const element = spyAnchor(id);
    if (element) observer.observe(element);
  }

  watchScroller();
};

export const registerSections = (ids: readonly string[]) => {
  if (!initTime) initTime = Date.now();
  if (registeredPath !== location.pathname) savedSection = '';
  registeredPath = location.pathname;

  for (const id of ids) {
    if (!sections.has(id)) sections.set(id, 0);
  }
  rebuild();

  if (pendingScrollTarget && sections.has(pendingScrollTarget)) {
    savedSection = '';
    pendingFrameAttempts = 0;
    requestAnimationFrame(tryFlushPendingScroll);
    return;
  }

  // Re-registration (effect re-run): restore saved section without scrolling
  if (savedSection && sections.has(savedSection)) {
    currentSection = savedSection;
    savedSection = '';
    markActiveLinks();
    notify();
    return;
  }
  savedSection = '';

  // In the init window the hash overrides even a `currentSection` that a child already set
  const hash = location.hash.slice(1);
  const inInitWindow = Date.now() - initTime < 500;
  if (hash && sections.has(hash) && currentSection !== hash && (inInitWindow || !currentSection)) {
    currentSection = hash;
    pinnedSection = hash;
    markActiveLinks();
    notify();
    holdArrivalTarget(hash);
    return;
  }

  if (!currentSection && ids.length) {
    currentSection = ids[0];
    markActiveLinks();
    notify();
  }
};

export const unregisterSections = (ids: readonly string[]) => {
  for (const id of ids) sections.delete(id);

  if (!sections.size) {
    observer?.disconnect();
    observer = null;
    unwatchScroller();
    pinnedSection = '';
    savedSection = currentSection;
    queueMicrotask(() => {
      savedSection = '';
    });
    if (currentSection !== '') {
      currentSection = '';
      markActiveLinks();
      notify();
    }
    initTime = 0;
  } else {
    rebuild();
  }
};

/** Stops at the element's scroll margin, like a hash scroll on load. */
const performScroll = (element: HTMLElement, id: string) => {
  const scroller = getScrollParent(element);
  const delta = element.getBoundingClientRect().top - viewportTopOf(scroller);
  const targetTop = scrollTopOf(scroller) + delta - Number.parseFloat(getComputedStyle(element).scrollMarginTop);
  const smooth = Math.abs(delta) < window.innerHeight * 2;

  stopScrollEndWait();
  programmaticScroll = true;
  pinnedSection = id;

  if (location.hash !== `#${id}`) replaceUrl(`#${id}`);

  // Re-assert scroll across two frames to win the race against TanStack Router's async scrollRestoration.
  const applyScroll = () => scroller.scrollTo({ top: targetTop, behavior: smooth ? 'smooth' : 'instant' });
  applyScroll();
  requestAnimationFrame(() => {
    applyScroll();
    requestAnimationFrame(() => {
      applyScroll();
      stopScrollEndWait = onScrollEnd(scroller, endProgrammaticScroll);
    });
  });

  if (currentSection !== id) {
    currentSection = id;
    markActiveLinks();
    notify();
  }
};

/** Keeps a queued scroll off a collapsed container. */
const isLaidOut = (element: HTMLElement): boolean => {
  if (typeof element.checkVisibility === 'function') {
    return element.checkVisibility({ contentVisibilityAuto: true, visibilityProperty: true });
  }
  if (element.offsetParent === null) return false;
  return element.getBoundingClientRect().height > 0;
};

const tryFlushPendingScroll = () => {
  if (!pendingScrollTarget) return;

  const element = spyAnchor(pendingScrollTarget);
  if (element && isLaidOut(element)) {
    const id = pendingScrollTarget;
    pendingScrollTarget = null;
    pendingFrameAttempts = 0;
    performScroll(element, id);
    return;
  }

  if (pendingFrameAttempts++ < maxPendingFrames) {
    requestAnimationFrame(tryFlushPendingScroll);
  } else {
    pendingScrollTarget = null;
    pendingFrameAttempts = 0;
  }
};

/** Queues a hidden or missing target until it is laid out. */
export const scrollToSectionById = (id: string) => {
  pendingScrollTarget = id;
  pendingFrameAttempts = 0;
  requestAnimationFrame(tryFlushPendingScroll);
};

/** A plain click on a link to a section of this page scrolls there; a modified click opens the link. */
export const scrollToSectionOnClick = (event: MouseEvent, id: string) => {
  if (isModifiedClick(event)) return;
  event.preventDefault();
  scrollToSectionById(id);
};
