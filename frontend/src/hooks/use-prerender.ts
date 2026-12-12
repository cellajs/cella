// review:flipvanhaaren status:reviewed (2026-12-12, 4dfb69a3)

import { type CSSProperties, useEffect, useRef } from 'react';
import { create } from 'zustand';

interface PrerenderState {
  /** Section id by scope. */
  targets: Record<string, string | undefined>;
  /** Undefined clears the scope's target. */
  setTarget: (scope: string, sectionId: string | undefined) => void;
}

const usePrerenderStore = create<PrerenderState>((set) => ({
  targets: {},
  setTarget: (scope, sectionId) =>
    set((state) => {
      if (state.targets[scope] === sectionId) return state;
      return { targets: { ...state.targets, [scope]: sectionId } };
    }),
}));

const hiddenStyle: CSSProperties = { contentVisibility: 'hidden', height: 0, overflow: 'hidden' };

/** Prerendered sections mount hidden so opening them is instant. */
export function usePrerenderSection(scope: string, sectionId: string, isOpen: boolean) {
  const isPrerendered = usePrerenderStore((state) => state.targets[scope] === sectionId);
  const shouldMount = isOpen || isPrerendered;
  const style = shouldMount && !isOpen ? hiddenStyle : undefined;

  return { shouldMount, style };
}

/** Debounced so quick scrolling does not churn the DOM. */
export function usePrerenderTrigger(scope: string) {
  const setTarget = usePrerenderStore((state) => state.setTarget);
  const timerRef = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timerRef.current), []);

  const prerender = (sectionId: string) => {
    clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => setTarget(scope, sectionId), 150);
  };

  return { prerender };
}
