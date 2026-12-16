// review:unreviewed

import { type ComponentProps, type CSSProperties, type RefObject, useEffect, useRef, useState } from 'react';
import { watchScrollTravel } from '~/hooks/use-scroll-visibility';
import { cn } from '~/utils/cn';
import { getScrollParent, viewportTopOf } from '~/utils/scroll-parent';

interface StickyBoxProps extends Omit<ComponentProps<'div'>, 'ref'> {
  /** In px, added to the sticky stack above. */
  offsetTop?: number;
  /** Scrolls away on the way down and slides back in on scroll up. */
  hideWhenOutOfView?: boolean;
  /** CSS custom property the bar publishes its height to on the parent, e.g. `--sticky-stack-nav`. */
  publishVar?: string;
}

// Heights that bars above publish on a shared parent; the larger one counts.
const stackVars = ['--sticky-stack-nav', '--sticky-stack-top'] as const;
const stackPinVar = '--sticky-stack-pin';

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

function publishHeight(bar: HTMLElement, host: HTMLElement, name: string) {
  const publish = () => host.style.setProperty(name, `${bar.offsetHeight}px`);
  publish();
  const observer = new ResizeObserver(publish);
  observer.observe(bar);
  return () => observer.disconnect();
}

/** Pins the element in `ref` below the sticky stack; its parent keeps a viewport of height, or a narrowing list would pull it down. */
export function useStackedPin(ref: RefObject<HTMLElement | null>, enabled: boolean): CSSProperties | undefined {
  useEffect(() => {
    const bar = ref.current;
    let host = bar?.parentElement;
    while (host && getComputedStyle(host).display === 'contents') host = host.parentElement;
    if (!enabled || !bar || !host) return;

    const previous = {
      pin: host.style.getPropertyValue(stackPinVar),
      minHeight: host.style.getPropertyValue('min-height'),
      overflowAnchor: host.style.getPropertyValue('overflow-anchor'),
    };
    host.style.setProperty('min-height', '100dvh');
    // Scroll anchoring would slide the list under the pinned element when rows above it leave.
    host.style.setProperty('overflow-anchor', 'none');

    const stopPublishing = publishHeight(bar, host, stackPinVar);
    return () => {
      stopPublishing();
      host.style.setProperty(stackPinVar, previous.pin);
      host.style.setProperty('min-height', previous.minHeight);
      host.style.setProperty('overflow-anchor', previous.overflowAnchor);
    };
  }, [ref, enabled]);

  return enabled ? { position: 'sticky', top: stackOffsetCss(stackPinVar) } : undefined;
}

/** `parked` hides the bar just above the pin line without a slide: the slide in starts there. */
type HidePhase = 'flow' | 'parked' | 'pinned' | 'hidden';

/** Pins below the bars that publish a stack variable; its own `publishVar` never counts, or it would inherit its own height. */
export function StickyBox({ offsetTop = 0, hideWhenOutOfView, publishVar, children, className, style, ...props }: StickyBoxProps) {
  const barRef = useRef<HTMLDivElement>(null);
  const sentinelRef = useRef<HTMLDivElement>(null);

  const [phase, setPhase] = useState<HidePhase>('flow');
  if (!hideWhenOutOfView && phase !== 'flow') setPhase('flow');

  useEffect(() => {
    const sentinel = sentinelRef.current;
    const bar = barRef.current;
    if (!sentinel || !bar) return;
    const scrollParent = getScrollParent(sentinel);
    const root = scrollParent instanceof HTMLElement ? scrollParent : null;
    const observer = new IntersectionObserver(
      ([{ rootBounds, isIntersecting, boundingClientRect }]) => {
        if (rootBounds) bar.toggleAttribute('data-stuck', !isIntersecting && boundingClientRect.top < rootBounds.top);
      },
      { root, rootMargin: `${-offsetTop}px 0px 0px 0px`, threshold: [0] },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [offsetTop]);

  useEffect(() => {
    const sentinel = sentinelRef.current;
    const bar = barRef.current;
    if (!hideWhenOutOfView || !sentinel || !bar) return;
    const scrollParent = getScrollParent(sentinel);
    let scrollingUp = false;
    return watchScrollTravel(scrollParent, (travel) => {
      // Travel 0 is a restart, as by a programmatic scroll: it never reveals the bar.
      if (travel === 0) scrollingUp = false;
      else if (Math.abs(travel) > 10) scrollingUp = travel < 0;

      const placeTop = sentinel.getBoundingClientRect().top - viewportTopOf(scrollParent) - offsetTop - stackOffset(bar, publishVar);
      const placeOffScreen = placeTop + bar.offsetHeight <= 0;

      setPhase((prev) => {
        if (placeTop >= 0) return 'flow';
        if (prev === 'pinned') return placeOffScreen && !scrollingUp ? 'hidden' : 'pinned';
        if (!placeOffScreen) return 'flow';
        if (prev === 'flow') return 'parked';
        return scrollingUp ? 'pinned' : prev;
      });
    });
  }, [hideWhenOutOfView, offsetTop, publishVar]);

  useEffect(() => {
    const bar = barRef.current;
    const host = bar?.parentElement;
    if (!publishVar || !bar || !host) return;
    const stopPublishing = publishHeight(bar, host, publishVar);
    return () => {
      stopPublishing();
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
      if (phase !== 'parked') barStyle.transition = 'transform 300ms ease, opacity 300ms ease';
      if (phase !== 'pinned') {
        barStyle.transform = 'translateY(-100%)';
        barStyle.opacity = 0;
        barStyle.pointerEvents = 'none';
      }
    }
  }

  return (
    <>
      <div ref={sentinelRef} aria-hidden className="pointer-events-none -mb-px h-px" />
      <div
        ref={barRef}
        // Unstuck through CSS while editing: a second render tree would remount the content on every focus change.
        className={cn(className, 'in-[.text-editing]:static!')}
        style={barStyle}
        {...props}
        onFocus={(event) => {
          props.onFocus?.(event);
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
