// review:reviewed by:flipvanhaaren (2026-12-12, 4dfb69a3)

import { type CSSProperties, useEffect, useRef } from 'react';
import { create } from 'zustand';

interface PrerenderStoreState {
  /** Section id by group. */
  targets: Record<string, string | undefined>;
  /** Undefined clears the group's target. */
  setTarget: (group: string, sectionId: string | undefined) => void;
}

const usePrerenderStore = create<PrerenderStoreState>((set) => ({
  targets: {},
  setTarget: (group, sectionId) =>
    set((state) => {
      if (state.targets[group] === sectionId) return state;
      return { targets: { ...state.targets, [group]: sectionId } };
    }),
}));

const hiddenStyle: CSSProperties = { contentVisibility: 'hidden', height: 0, overflow: 'hidden' };

/** Prerendered sections mount hidden so opening them is instant. */
export function usePrerenderSection(group: string, sectionId: string, isOpen: boolean) {
  const isPrerendered = usePrerenderStore((state) => state.targets[group] === sectionId);
  const shouldMount = isOpen || isPrerendered;
  const style = shouldMount && !isOpen ? hiddenStyle : undefined;

  return { shouldMount, style };
}

/** Debounced so quick scrolling does not churn the DOM. */
export function usePrerenderTrigger(group: string) {
  const timerRef = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timerRef.current), []);

  const prerender = (sectionId: string) => {
    clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => usePrerenderStore.getState().setTarget(group, sectionId), 150);
  };

  return { prerender };
}
