// review status:unreviewed

import { create } from 'zustand';

/** The error boundary a debug crash reaches: the content's, or the app layout's root boundary. */
type CrashSite = 'content' | 'layout';

const useCrashStore = create<{ site: CrashSite | null }>(() => ({ site: null }));

/** Makes the `DebugCrash` at `site` throw at its next render, once. */
export const crashAt = (site: CrashSite) => {
  useCrashStore.setState({ site });
  setTimeout(() => useCrashStore.setState({ site: null }));
};

export function DebugCrash({ site }: { site: CrashSite }) {
  const armed = useCrashStore((state) => state.site === site);
  if (armed) throw new Error(`Debug crash under the ${site} boundary`);
  return null;
}
