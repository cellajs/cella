// review:unreviewed

import { type QueryClient, useQueryClient } from '@tanstack/react-query';
import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useBodyClass } from '~/hooks/use-body-class';
import { useOnlineManager } from '~/hooks/use-online-manager';
import { useDialoger } from '~/modules/common/dialoger/dialoger-store';
import { useDropdowner } from '~/modules/common/dropdowner/dropdowner-store';
import { useSheeter } from '~/modules/common/sheeter/sheeter-store';
import { reloadApp } from '~/service-worker/app-update';
import { cn } from '~/utils/cn';

// Hold the indicator still briefly, then glide it off-screen.
const exitHoldMs = 100;
const exitMs = 450;
// Minimum swipe distance before the pull-to-refresh UI appears and starts counting (px).
const activationThreshold = 30;
// Pull distance that shows only the empty circle before progress starts (px).
const emptyPhase = 30;
// Pull past the empty circle that refreshes, and the farthest the indicator follows (px).
const refreshThreshold = 90;
const maximumPullLength = 200;
// The full ring is cut into this many rounded pieces, this thick (viewBox units), filling this share of the ring.
const pieceCount = 8;
const pieceStroke = 5;
const pieceFill = 0.66;
const spinMs = 3000;

type Phase = 'idle' | 'refreshing' | 'exiting';

/** Whether the target or any box around it, the page included, is scrolled down: the touch then scrolls that box. */
function isScrolledDown(target: EventTarget | null) {
  for (let element = target instanceof Element ? target : null; element; element = element.parentElement) {
    if (element.scrollTop > 0) return true;
  }
  return false;
}

/** Resolves true when a query fetched while `onRefresh` ran. */
async function refreshQueries(queryClient: QueryClient, onRefresh: () => Promise<void>) {
  let sawFetch = false;
  const check = () => {
    sawFetch ||= queryClient.isFetching() > 0;
  };
  const unsubscribe = queryClient.getQueryCache().subscribe(check);
  check();
  await onRefresh().catch((error) => console.error('[PullToRefresh] Refresh failed:', error));
  unsubscribe();
  return sawFetch;
}

interface PullToRefreshProps {
  onRefresh: () => Promise<void>;
}

export function PullToRefresh({ onRefresh }: PullToRefreshProps) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const isOnline = useOnlineManager();
  const [pullPosition, setPullPosition] = useState(0);
  const [phase, setPhase] = useState<Phase>('idle');

  const pullStartRef = useRef<number | null>(null);
  const isDraggingRef = useRef(false);
  // Mirrors `pullPosition` for the touch handlers, which would otherwise re-bind on every move
  const pullPositionRef = useRef(0);

  const refresh = useEffectEvent(async () => {
    setPhase('refreshing');
    // A static route has nothing to refetch: skip the animation and hard-reload.
    if (await refreshQueries(queryClient, onRefresh)) setPhase('exiting');
    else void reloadApp();
  });

  const isRefreshing = phase === 'refreshing';
  const isActive = phase !== 'idle';
  const isPulling = pullPosition > 0;

  const hasOpenSheet = useSheeter((state) => state.sheets.some((sheet) => sheet.open));
  const hasOpenDialog = useDialoger((state) => state.dialogs.some((dialog) => dialog.open));
  const hasOpenDropdown = useDropdowner((state) => state.dropdowns.some((dropdown) => dropdown.open));
  const disabled = !isOnline || hasOpenSheet || hasOpenDialog || hasOpenDropdown;

  useEffect(() => {
    if (disabled) return;

    const setPull = (position: number) => {
      pullPositionRef.current = position;
      setPullPosition(position);
    };

    const cancelPull = () => {
      pullStartRef.current = null;
      isDraggingRef.current = false;
      setPull(0);
    };

    const startPull = (event: TouchEvent) => {
      const touch = event.targetTouches[0];
      if (!touch || touch.clientY > window.innerHeight * 0.4 || isScrolledDown(event.target)) return;

      setPhase('idle'); // cancel any in-progress exit animation
      pullStartRef.current = touch.screenY;
      isDraggingRef.current = true;
    };

    const movePull = (event: TouchEvent) => {
      if (!isDraggingRef.current || pullStartRef.current === null) return;

      const touch = event.targetTouches[0];
      if (!touch) return;

      const rawDelta = touch.screenY - pullStartRef.current;
      if (rawDelta < activationThreshold) return setPull(0);

      setPull(Math.max(0, Math.min(rawDelta - activationThreshold, maximumPullLength)));
    };

    const endPull = () => {
      if (!isDraggingRef.current) return;

      const pulledEnough = pullPositionRef.current - emptyPhase >= refreshThreshold;
      cancelPull();
      if (pulledEnough) void refresh();
    };

    // Passive listeners: `overscroll-none` on html and body already turns off the native pull-to-refresh
    window.addEventListener('touchstart', startPull, { passive: true });
    window.addEventListener('touchmove', movePull, { passive: true });
    window.addEventListener('touchend', endPull);
    // A touch the browser takes over must not leave the pull half-drawn
    window.addEventListener('touchcancel', cancelPull);

    return () => {
      window.removeEventListener('touchstart', startPull);
      window.removeEventListener('touchmove', movePull);
      window.removeEventListener('touchend', endPull);
      window.removeEventListener('touchcancel', cancelPull);
      // An overlay opening mid-pull disables the effect: drop the pull to keep it from freezing on screen
      cancelPull();
    };
  }, [disabled]);

  useBodyClass({ 'overflow-hidden': isPulling });

  const progressPull = Math.max(0, pullPosition - emptyPhase);
  const clamped = Math.min(progressPull, refreshThreshold);
  const progress = clamped / refreshThreshold;

  // Rings thicken inward from a fixed outer edge at radius 20 while the pull grows, up to `pieceStroke`
  const stroke = isActive ? pieceStroke : 3 + progress * (pieceStroke - 3);
  const backgroundStroke = stroke + 6;
  const radius = 20 - backgroundStroke / 2;
  const circumference = 2 * Math.PI * radius;

  // A round cap adds half the stroke to each end of a dash.
  const segment = circumference / pieceCount;
  const pieceDash = segment * pieceFill - pieceStroke;
  const piecesDashArray = `${pieceDash} ${segment - pieceDash}`;

  const strokeDashoffset = circumference * (1 - progress);

  if (!isPulling && phase === 'idle') return null;

  const isExiting = phase === 'exiting';
  // Moved by transform: the release and exit glides run on the compositor while the refresh re-renders the page
  const offset = isExiting ? -20 : isRefreshing ? 48 : Math.min(pullPosition / 1.5, 120);
  const opacity = isExiting ? 0 : isActive || isPulling ? 1 : 0;
  const transition = isPulling
    ? 'none'
    : isExiting
      ? `transform ${exitMs}ms ease-in ${exitHoldMs}ms, opacity ${exitMs}ms ease-in ${exitHoldMs}ms`
      : 'transform 0.3s ease-out, opacity 0.3s ease-out';

  return (
    <div
      onTransitionEnd={(event) => {
        if (isExiting && event.propertyName === 'opacity') setPhase('idle');
      }}
      style={{ transform: `translateY(${offset}px)`, opacity, transition }}
      className="fixed inset-x-1/2 top-0 z-300 size-8 -translate-x-1/2"
    >
      <svg
        className={cn('size-8', isActive && 'animate-spin')}
        viewBox="0 0 40 40"
        // Follows the finger with no transition: a transition restarted on every touchmove lurches during a slow pull
        style={isActive ? { animationDuration: `${spinMs}ms` } : { transform: `rotate(${pullPosition * 2}deg)` }}
      >
        <title>{t('c:pull_to_refresh')}</title>
        <circle cx="20" cy="20" r={radius} fill="none" stroke="currentColor" strokeWidth={backgroundStroke} className="text-background opacity-70" />
        <circle
          cx="20"
          cy="20"
          r={radius}
          fill="none"
          stroke="currentColor"
          strokeWidth={stroke}
          strokeDasharray={isActive ? piecesDashArray : circumference}
          strokeDashoffset={isActive ? 0 : strokeDashoffset}
          strokeLinecap="round"
          style={{ '--ring-segment': segment }}
          className={cn('text-foreground', isActive && 'animate-ring-cut')}
        />
      </svg>
    </div>
  );
}
