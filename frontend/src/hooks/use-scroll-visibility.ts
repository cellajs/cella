// review:flipvanhaaren status:reviewed (2026-12-12, 28e34c95)

import { useEffect, useRef, useState } from 'react';

const hideThreshold = 10; // Downward travel that hides
const showThreshold = 64; // Upward travel that shows again, high enough to ignore a finger settling
const topZone = 8; // Always shows this close to the top; the floating action's label expands at the same offset
const maxGestureDelta = 150; // Larger single-frame jumps are hash jumps/restorations, not finger scrolls
const minVisibleMs = 800; // Grace period after showing before a down-scroll may hide again
const resetCooldownMs = 500; // Swallows layout-driven scroll jank after a reset, e.g. a drawer closing
const initialCooldownMs = 500; // Keeps a restored scroll position from hiding the buttons on mount

const scrollHeight = () => document.documentElement.scrollHeight;

/** Visible on window scroll up, hidden on scroll down. */
export const useScrollVisibility = (enabled = true) => {
  const [isVisible, setIsVisible] = useState(true);
  // Read by the scroll handler, where the state would lag a render
  const isVisibleRef = useRef(true);
  const lastScrollYRef = useRef(0);
  const lastScrollHeightRef = useRef(0);
  const shownAtRef = useRef(0);
  // Signed travel since the scroll last turned: negative is up
  const travelRef = useRef(0);
  const tickingRef = useRef(false);
  const cooldownUntilRef = useRef(Date.now() + initialCooldownMs);

  const reset = () => {
    isVisibleRef.current = true;
    setIsVisible(true);
    shownAtRef.current = Date.now();
    lastScrollYRef.current = window.scrollY;
    lastScrollHeightRef.current = scrollHeight();
    travelRef.current = 0;
    cooldownUntilRef.current = Date.now() + resetCooldownMs;
  };

  useEffect(() => {
    if (!enabled) {
      isVisibleRef.current = true;
      setIsVisible(true);
      return;
    }

    // Start the baselines at the actual position to handle restored scroll on page reload
    lastScrollYRef.current = window.scrollY;
    lastScrollHeightRef.current = scrollHeight();

    const updateVisibility = () => {
      const currentY = window.scrollY;
      tickingRef.current = false;
      const isAtTop = currentY <= topZone;

      // Before the early returns: a jump to the top also shows the buttons
      if (isAtTop && !isVisibleRef.current) {
        shownAtRef.current = Date.now();
        isVisibleRef.current = true;
        setIsVisible(true);
      }

      // A height change scrolls by anchoring, not by gesture. Travel stays: a virtual list measures rows mid-scroll.
      const currentHeight = scrollHeight();
      if (currentHeight !== lastScrollHeightRef.current) {
        lastScrollHeightRef.current = currentHeight;
        lastScrollYRef.current = currentY;
        return;
      }

      if (Date.now() < cooldownUntilRef.current) {
        lastScrollYRef.current = currentY;
        travelRef.current = 0;
        return;
      }

      const delta = currentY - lastScrollYRef.current;
      if (delta === 0) return;
      lastScrollYRef.current = currentY;

      if (Math.abs(delta) > maxGestureDelta) {
        travelRef.current = 0;
        return;
      }

      travelRef.current = Math.sign(delta) === Math.sign(travelRef.current) ? travelRef.current + delta : delta;

      // Never hides at the top, where iOS springing back from an overscroll travels down
      if (travelRef.current < -showThreshold) {
        shownAtRef.current = Date.now();
        isVisibleRef.current = true;
        setIsVisible(true);
      } else if (travelRef.current > hideThreshold && !isAtTop && Date.now() - shownAtRef.current > minVisibleMs) {
        isVisibleRef.current = false;
        setIsVisible(false);
      }
    };

    const handleScroll = () => {
      if (!tickingRef.current) {
        requestAnimationFrame(updateVisibility);
        tickingRef.current = true;
      }
    };

    window.addEventListener('scroll', handleScroll, { passive: true });
    return () => window.removeEventListener('scroll', handleScroll);
  }, [enabled]);

  return { isVisible, reset };
};
