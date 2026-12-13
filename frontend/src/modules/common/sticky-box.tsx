// review status:unreviewed

import { type ComponentProps, type CSSProperties, type RefObject, useEffect, useRef, useState } from 'react';
import { isProgrammaticScroll } from '~/hooks/scroll-spy-store';
import { cn } from '~/utils/cn';
import { getScrollParent, scrollTopOf, viewportTopOf } from '~/utils/scroll-parent';

interface StickyBoxProps extends Omit<ComponentProps<'div'>, 'ref'> {
  /** In px, from the top of the scroll container. */
  offsetTop?: number;
  /** Scrolls away on the way down and slides in at the pin line on scroll up, while its own place is off screen. */
  hideWhenOutOfView?: boolean;
  /** CSS custom property the bar publishes its height to on the parent, e.g. `--sticky-stack-nav`. */
  publishVar?: string;
}

const stackVars = ['--sticky-stack-nav', '--sticky-stack-top'] as const;
// Published by `useStackedPin`: the pinned bar's height
const stackPinVar = '--sticky-stack-pin';

/** Offset in px that the stack variables add to the bar's pin line. */
export function stackOffset(bar: HTMLElement, publishVar?: string) {
  const barStyles = getComputedStyle(bar);
  const read = (stackVar: string) => Number.parseFloat(barStyles.getPropertyValue(stackVar)) || 0;
  return Math.max(...stackVars.filter((stackVar) => stackVar !== publishVar).map(read)) + read(stackPinVar);
}

/** `stackOffset` as a CSS length: an element that pins with it follows the variables without a rerender. */
export function stackOffsetCss(publishVar?: string) {
  const consumedVars = stackVars.filter((stackVar) => stackVar !== publishVar).map((stackVar) => `var(${stackVar}, 0px)`);
  const stack = consumedVars.length > 1 ? `max(${consumedVars.join(', ')})` : (consumedVars[0] ?? '0px');
  return publishVar === stackPinVar ? stack : `calc(${stack} + var(${stackPinVar}, 0px))`;
}

export function scrollToPinLine(node: HTMLElement) {
  const scrollParent = getScrollParent(node);
  const pinLine = viewportTopOf(scrollParent) + (Number.parseFloat(getComputedStyle(node).top) || 0);
  const distance = node.getBoundingClientRect().top - pinLine;
  if (distance > 0) scrollParent.scrollBy({ top: distance });
}

/**
 * Pins the element in `ref` below the sticky stack while `enabled`; later bars in its parent pin below the element.
 * The parent keeps a viewport of height: a list that narrows under the element cannot pull the element down the page.
 */
export function useStackedPin(ref: RefObject<HTMLElement | null>, enabled: boolean): CSSProperties | undefined {
  useEffect(() => {
    const bar = ref.current;
    // A `display: contents` wrapper has no box, and the bars after it sit outside it
    let host = bar?.parentElement;
    while (host && getComputedStyle(host).display === 'contents') host = host.parentElement;
    if (!enabled || !bar || !host) return;

    const previous = {
      pin: host.style.getPropertyValue(stackPinVar),
      minHeight: host.style.getPropertyValue('min-height'),
      overflowAnchor: host.style.getPropertyValue('overflow-anchor'),
    };
    // Through setProperty: the React Compiler refuses a property assignment on a value read from a hook argument
    host.style.setProperty('min-height', '100dvh');
    // Chrome otherwise moves the page when rows above the visible one leave, sliding the list under the element
    host.style.setProperty('overflow-anchor', 'none');

    const publish = () => host.style.setProperty(stackPinVar, `${bar.offsetHeight}px`);
    publish();
    const observer = new ResizeObserver(publish);
    observer.observe(bar);
    return () => {
      observer.disconnect();
      // An empty value removes the property
      host.style.setProperty(stackPinVar, previous.pin);
      host.style.setProperty('min-height', previous.minHeight);
      host.style.setProperty('overflow-anchor', previous.overflowAnchor);
    };
  }, [enabled]);

  // Reads the stack in CSS: the page tabs can change height after the element pins
  return enabled ? { position: 'sticky', top: stackOffsetCss(stackPinVar) } : undefined;
}

/** A `parked` bar sits just above the pin line, put there without a slide because its place was off screen. */
type HidePhase = 'flow' | 'parked' | 'pinned' | 'hidden';

/**
 * Pins at the larger stack variable, plus `offsetTop`: `--sticky-stack-top` already folds in the nav offset.
 * A bar never reads its own `publishVar`: the bar would inherit its own height back from the parent.
 */
export function StickyBox({ offsetTop = 0, hideWhenOutOfView, publishVar, children, className, style, ...rest }: StickyBoxProps) {
  const barRef = useRef<HTMLDivElement>(null);
  const sentinelRef = useRef<HTMLDivElement>(null);

  const [stuck, setStuck] = useState(false);
  const [phase, setPhase] = useState<HidePhase>('flow');
  if (!hideWhenOutOfView && phase !== 'flow') setPhase('flow');

  // `data-sticky` follows the sentinel: once it scrolls past the pin line the bar counts as stuck
  useEffect(() => {
    const sentinel = sentinelRef.current;
    if (!sentinel) return;
    const scrollParent = getScrollParent(sentinel);
    const root = scrollParent instanceof HTMLElement ? scrollParent : null;
    const observer = new IntersectionObserver(
      ([{ rootBounds, isIntersecting, boundingClientRect }]) => {
        if (rootBounds) setStuck(!isIntersecting && boundingClientRect.top < rootBounds.top);
      },
      { root, rootMargin: `${-offsetTop}px 0px 0px 0px`, threshold: [0] },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [offsetTop]);

  // While its place is off screen, a `hideWhenOutOfView` bar slides in or out at the pin line by scroll direction
  useEffect(() => {
    const sentinel = sentinelRef.current;
    const bar = barRef.current;
    if (!hideWhenOutOfView || !sentinel || !bar) return;
    const scrollParent = getScrollParent(sentinel);
    let lastScrollY = scrollTopOf(scrollParent);
    let accumulated = 0;
    let scrollingUp = false;
    let ticking = false;
    let frame = 0;
    const onScroll = () => {
      if (ticking) return;
      ticking = true;
      frame = requestAnimationFrame(() => {
        const currentY = scrollTopOf(scrollParent);
        const delta = currentY - lastScrollY;
        // A direction counts after 10px of travel; a programmatic scroll never reveals the bar
        accumulated = Math.sign(delta) === Math.sign(accumulated) ? accumulated + delta : delta;
        if (isProgrammaticScroll()) scrollingUp = false;
        else if (Math.abs(accumulated) > 10) scrollingUp = accumulated < 0;

        // The sentinel marks the top of the bar's place, also while the bar is drawn elsewhere
        const placeTop = sentinel.getBoundingClientRect().top - viewportTopOf(scrollParent) - offsetTop - stackOffset(bar, publishVar);
        const placeOffScreen = placeTop + bar.offsetHeight <= 0;

        setPhase((prev) => {
          if (placeTop >= 0) return 'flow';
          // A pinned bar stays while its place scrolls back beneath the bar, and hides on a scroll down
          if (prev === 'pinned') return placeOffScreen && !scrollingUp ? 'hidden' : 'pinned';
          if (!placeOffScreen) return 'flow';
          // From `flow` the bar parks for a frame first: the slide in needs a position to start from
          if (prev === 'flow') return 'parked';
          return scrollingUp ? 'pinned' : prev;
        });
        lastScrollY = currentY;
        ticking = false;
      });
    };
    scrollParent.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      scrollParent.removeEventListener('scroll', onScroll);
    };
  }, [hideWhenOutOfView, offsetTop, publishVar]);

  useEffect(() => {
    const bar = barRef.current;
    const host = bar?.parentElement;
    if (!publishVar || !bar || !host) return;
    const publish = () => host.style.setProperty(publishVar, `${bar.offsetHeight}px`);
    publish();
    const observer = new ResizeObserver(publish);
    observer.observe(bar);
    return () => {
      observer.disconnect();
      host.style.removeProperty(publishVar);
    };
  }, [publishVar]);

  // `top` must never transition: it would interpolate the switch between flow and pinned and park at stale offsets
  const barStyle: CSSProperties = { ...style, position: 'sticky', top: `calc(${stackOffsetCss(publishVar)} + ${offsetTop}px)` };
  if (hideWhenOutOfView) {
    if (phase === 'flow') {
      barStyle.position = 'relative';
      barStyle.top = undefined;
    } else {
      // No transition into `parked`: animating the move off screen would flash the bar at the pin line
      if (phase !== 'parked') barStyle.transition = 'transform 300ms ease, opacity 300ms ease';
      if (phase !== 'pinned') {
        barStyle.transform = 'translateY(-100%)';
        barStyle.opacity = 0;
        barStyle.pointerEvents = 'none';
      }
    }
  }

  // Only the sentinel precedes the bar, so its sticky containing block is the caller's parent
  return (
    <>
      <div ref={sentinelRef} aria-hidden className="pointer-events-none -mb-px h-px" />
      <div
        ref={barRef}
        // Unstuck through CSS while editing: a second render tree would remount the bar's content on every focus change
        className={cn(className, 'in-[.text-editing]:static!')}
        data-sticky={stuck}
        style={barStyle}
        {...rest}
        // A keyboard reader who tabs into a bar that is slid out gets it slid in
        onFocus={(event) => {
          rest.onFocus?.(event);
          if (phase === 'parked' || phase === 'hidden') setPhase('pinned');
        }}
      >
        {children}
      </div>
    </>
  );
}
// ISC License

// Copyright (c) 2022, Daniel Berndt

// Permission to use, copy, modify, and/or distribute this software for any
// purpose with or without fee is hereby granted, provided that the above
// copyright notice and this permission notice appear in all copies.

// THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
// WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
// MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR
// ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
// WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
// ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF
// OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.
