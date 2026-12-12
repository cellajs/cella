// review:flipvanhaaren status:reviewed (2026-12-12, ff976715)

import { useEffect, useSyncExternalStore } from 'react';
import { getSection, registerSections, subscribeSection, unregisterSections } from '~/hooks/scroll-spy-store';

/** The store writes the current section's id to the URL hash. */
export const useScrollSpy = (sectionIds?: readonly string[]) => {
  // Keyed on the ids: callers pass a fresh array each render. Section ids hold no whitespace, so the join round-trips.
  const idsKey = sectionIds?.join('\n') ?? '';

  useEffect(() => {
    if (!idsKey) return;
    const ids = idsKey.split('\n');
    registerSections(ids);
    return () => unregisterSections(ids);
  }, [idsKey]);
};

/** Updates once scrolling settles, and at once on `scrollToSectionById`. */
export const useCurrentSection = () => useSyncExternalStore(subscribeSection, getSection);

/** Render after lazy content inside its Suspense boundary: the spy observes only anchors present at registration. */
export function RegisterSpySections({ ids }: { ids: readonly string[] }) {
  useScrollSpy(ids);
  return null;
}
