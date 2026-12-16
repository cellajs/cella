// review:unreviewed

import { useEffect, useLayoutEffect, useRef, useState } from 'react';

const glideTiming: KeyframeAnimationOptions = { duration: 400, easing: 'ease' };

interface Geometry {
  x: number;
  width: number;
}

const measure = (anchor: HTMLElement): Geometry => ({ x: (anchor.parentElement?.offsetLeft ?? 0) + anchor.offsetLeft, width: anchor.offsetWidth });

function paintedGeometry(bar: HTMLElement): Geometry {
  const { a, e } = new DOMMatrixReadOnly(getComputedStyle(bar).transform);
  return { x: e, width: a * bar.offsetWidth };
}

/** Moves the bar with `transform` only: the glide stays smooth while the tab switch mounts the next page. */
function createTabIndicator() {
  let bar: HTMLElement | null = null;
  // In mount order: the last anchor carries the bar.
  let shown: HTMLElement[] = [];
  let placed: Geometry | null = null;
  let glide: Animation | null = null;
  let observer: ResizeObserver | null = null;
  let observedAnchor: HTMLElement | null = null;
  let revealed = false;

  const place = (animate: boolean) => {
    if (!bar) return;
    const anchor = shown.at(-1);
    bar.style.opacity = anchor ? '1' : '0';
    if (!anchor) return;

    if (anchor !== observedAnchor) {
      if (observedAnchor) observer?.unobserve(observedAnchor);
      observer?.observe(anchor);
      observedAnchor = anchor;
    }

    const next = measure(anchor);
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

  const handleResize = () => {
    const anchor = shown.at(-1);
    if (!anchor || !placed) return;
    const next = measure(anchor);
    if (next.x !== placed.x || next.width !== placed.width) place(false);
  };

  return {
    setBar: (el: HTMLElement | null) => {
      observer?.disconnect();
      observer = null;
      observedAnchor = null;
      bar = el;
      if (!el) return;
      observer = new ResizeObserver(handleResize);
      if (el.parentElement) observer.observe(el.parentElement);
      place(false);
    },
    show: (anchor: HTMLElement) => {
      shown = [...shown.filter((item) => item !== anchor), anchor];
      place(true);
    },
    hide: (anchor: HTMLElement) => {
      const carried = shown.at(-1) === anchor;
      shown = shown.filter((item) => item !== anchor);
      if (carried) place(true);
    },
    reveal: (tab: HTMLElement) => {
      tab.scrollIntoView({ behavior: revealed ? 'smooth' : 'instant', inline: revealed ? 'center' : 'nearest', block: 'nearest' });
      revealed = true;
    },
    // `scrollIntoView` on a tab of a sticky bar can also move the page.
    center: (animate: boolean) => {
      const tab = shown.at(-1)?.parentElement;
      const row = bar?.parentElement?.parentElement;
      if (!tab || !row) return;
      row.scrollTo({ left: tab.offsetLeft + tab.offsetWidth / 2 - row.clientWidth / 2, behavior: animate ? 'smooth' : 'instant' });
    },
  };
}

export type TabIndicator = ReturnType<typeof createTabIndicator>;

/** `TabNavShell` renders the indicator's bar; `ActiveTabAnchor` moves it. */
export function useTabIndicator(): TabIndicator {
  const [indicator] = useState(createTabIndicator);
  return indicator;
}

interface TabIndicatorProps {
  indicator: TabIndicator;
}

/** Its parent has to be positioned: the bar's containing block and the tabs' `offsetParent`. */
export function TabIndicatorBar({ indicator }: TabIndicatorProps) {
  const { setBar } = indicator;
  return <span ref={setBar} aria-hidden className="bg-primary pointer-events-none absolute bottom-0 left-0 h-1 origin-left rounded-sm opacity-0" />;
}

/** Goes inside the active tab: the bar takes this anchor's box. */
export function ActiveTabAnchor({ indicator }: TabIndicatorProps) {
  const anchorRef = useRef<HTMLSpanElement>(null);

  useLayoutEffect(() => {
    const anchor = anchorRef.current;
    if (!anchor) return;
    indicator.show(anchor);
    return () => indicator.hide(anchor);
  }, [indicator]);

  useEffect(() => {
    const tab = anchorRef.current?.parentElement;
    if (tab) indicator.reveal(tab);
  }, [indicator]);

  return <span ref={anchorRef} className="absolute inset-x-2 bottom-0" />;
}
