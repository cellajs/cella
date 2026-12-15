// review:unreviewed

import { useEffect, useLayoutEffect, useRef, useState } from 'react';

/** `ease` tracks a critically damped spring; a glide on the compositor needs no delay for the page mount. */
const glideTiming: KeyframeAnimationOptions = { duration: 400, easing: 'ease' };

interface Geometry {
  x: number;
  width: number;
}

const measure = (marker: HTMLElement): Geometry => ({ x: (marker.parentElement?.offsetLeft ?? 0) + marker.offsetLeft, width: marker.offsetWidth });

function paintedGeometry(bar: HTMLElement): Geometry {
  const { a, e } = new DOMMatrixReadOnly(getComputedStyle(bar).transform);
  return { x: e, width: a * bar.offsetWidth };
}

/**
 * Moves the bar with `transform` only: the glide runs on the compositor while the tab switch mounts the next page.
 * The segmented control's pill animates its width, which keeps its ring and corners from stretching; a side list's bar moves between lists through motion's `layoutId`.
 */
function createTabIndicator() {
  let bar: HTMLElement | null = null;
  // Markers of the tabs that mounted an `ActiveTabMarker`, in mount order: the last marker carries the bar
  let shown: HTMLElement[] = [];
  let placed: Geometry | null = null;
  let glide: Animation | null = null;
  let observer: ResizeObserver | null = null;
  let observedMarker: HTMLElement | null = null;
  let revealed = false;

  const place = (animate: boolean) => {
    if (!bar) return;
    const marker = shown.at(-1);
    bar.style.opacity = marker ? '1' : '0';
    if (!marker) return;

    if (marker !== observedMarker) {
      if (observedMarker) observer?.unobserve(observedMarker);
      observer?.observe(marker);
      observedMarker = marker;
    }

    const next = measure(marker);
    const from = animate && placed && typeof bar.animate === 'function' ? paintedGeometry(bar) : null;
    glide?.cancel();
    glide = null;
    bar.style.width = `${next.width}px`;
    bar.style.transform = `translateX(${next.x}px)`;
    placed = next;

    if (!from || next.width <= 0 || (from.x === next.x && from.width === next.width)) return;
    const start = `translateX(${from.x}px) scaleX(${from.width / next.width})`;
    glide = bar.animate([{ transform: start }, { transform: bar.style.transform }], glideTiming);
  };

  // Viewport, font and label changes shift the offsets: follow them without a glide
  const handleResize = () => {
    const marker = shown.at(-1);
    if (!marker || !placed) return;
    const next = measure(marker);
    if (next.x !== placed.x || next.width !== placed.width) place(false);
  };

  return {
    setBar: (el: HTMLElement | null) => {
      observer?.disconnect();
      observer = null;
      observedMarker = null;
      bar = el;
      if (!el) return;
      observer = new ResizeObserver(handleResize);
      if (el.parentElement) observer.observe(el.parentElement);
      place(false);
    },
    show: (marker: HTMLElement) => {
      shown = [...shown.filter((item) => item !== marker), marker];
      place(true);
    },
    // A switch hides the old marker before showing the new one in the same commit: the bar glides on
    hide: (marker: HTMLElement) => {
      const carried = shown.at(-1) === marker;
      shown = shown.filter((item) => item !== marker);
      if (carried) place(true);
    },
    // The first reveal jumps to `nearest`: no glide replays after a skeleton, and a row that fits stays at its start
    reveal: (tab: HTMLElement) => {
      tab.scrollIntoView({ behavior: revealed ? 'smooth' : 'instant', inline: revealed ? 'center' : 'nearest', block: 'nearest' });
      revealed = true;
    },
    // Scrolls the row alone: scrollIntoView on a tab of a sticky bar can also move the page
    center: (animate: boolean) => {
      const tab = shown.at(-1)?.parentElement;
      const row = bar?.parentElement?.parentElement;
      if (!tab || !row) return;
      row.scrollTo({ left: tab.offsetLeft + tab.offsetWidth / 2 - row.clientWidth / 2, behavior: animate ? 'smooth' : 'instant' });
    },
  };
}

export type TabIndicator = ReturnType<typeof createTabIndicator>;

/** `TabNavShell` renders the indicator's bar; `ActiveTabMarker` moves it. */
export function useTabIndicator(): TabIndicator {
  const [indicator] = useState(createTabIndicator);
  return indicator;
}

interface TabIndicatorProps {
  indicator: TabIndicator;
}

/** The track is the bar's containing block and the tabs' offsetParent. An inset would scale along with `scaleX`. */
export function TabIndicatorBar({ indicator }: TabIndicatorProps) {
  const { setBar } = indicator;
  return <span ref={setBar} aria-hidden className="bg-primary pointer-events-none absolute bottom-0 left-0 h-1 origin-left rounded-sm opacity-0" />;
}

/** Goes inside the active tab: the bar takes this marker's box. */
export function ActiveTabMarker({ indicator }: TabIndicatorProps) {
  const markerRef = useRef<HTMLSpanElement>(null);

  useLayoutEffect(() => {
    const marker = markerRef.current;
    if (!marker) return;
    indicator.show(marker);
    return () => indicator.hide(marker);
  }, [indicator]);

  useEffect(() => {
    const tab = markerRef.current?.parentElement;
    if (tab) indicator.reveal(tab);
  }, [indicator]);

  return <span ref={markerRef} className="absolute inset-x-2 bottom-0" />;
}
