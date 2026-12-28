// review:unreviewed

import { create } from 'zustand';
import { devtools, persist } from 'zustand/middleware';
import { immer } from 'zustand/middleware/immer';
import { isDebugMode } from '~/env';
import { type LocalUserStore, localUserPersist } from '~/query/idb-kv-storage';

/** The first height after a load: a list grows later, as it is scrolled. */
export interface FrameFit {
  height: number;
  pinned: boolean;
  /** Content wraps by width: another window width has another height. */
  windowWidth: number;
  /** When the person last had the tab open, in ms; a tab that only loaded ahead was not opened. */
  openedAt: number;
}

interface LtiFrameStoreState {
  fitByResourceLink: Record<string, FrameFit>;

  noteFit: (resourceLinkId: string, fit: FrameFit) => void;
  reset: () => void;
}

const maxFits = 50;

const initStore = { fitByResourceLink: {} } satisfies Partial<LtiFrameStoreState>;

/** The size each LTI tab opened at, to open at again while its LTI tool loads. */
export const useLtiFrameStore = create<LtiFrameStoreState>()(
  devtools(
    persist(
      immer((set) => ({
        ...initStore,
        noteFit: (resourceLinkId, fit) =>
          set((state) => {
            const others = Object.entries(state.fitByResourceLink).filter(([id]) => id !== resourceLinkId);
            state.fitByResourceLink = Object.fromEntries([...others.slice(1 - maxFits), [resourceLinkId, fit]]);
          }),
        reset: () => set(initStore),
      })),
      {
        version: 2,
        partialize: (state) => ({ fitByResourceLink: state.fitByResourceLink }),
        ...localUserPersist('lti-frames', (): LocalUserStore => useLtiFrameStore),
      },
    ),
    { enabled: isDebugMode, name: 'lti frame store' },
  ),
);

export { useLtiFrameStore as ltiFrameStore };
