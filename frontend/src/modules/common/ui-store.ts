// review:unreviewed

import type { User } from 'sdk';
import { appConfig, type Theme } from 'shared';
import { create } from 'zustand';
import { createJSONStorage, devtools, persist } from 'zustand/middleware';
import { immer } from 'zustand/middleware/immer';
import { isDebugMode } from '~/env';
import { isEmbedded } from '~/lib/embedded-context';
import { memoryBoot, memoryStorage } from '~/lib/memory-boot';

export type Mode = 'light' | 'dark';

export type Contrast = User['contrast'];

interface UIStoreState {
  mode: Mode;
  setMode: (mode: Mode) => void;

  theme: Theme;
  setTheme: (theme: Theme) => void;

  /** `'more'` forces the raised tokens and keeps toasts open. */
  contrast: Contrast;
  setContrast: (contrast: Contrast) => void;

  /** Public route alert IDs dismissed before a user DB exists. */
  publicAlertsSeen: string[];
  setPublicAlertSeen: (alertId: string) => void;

  hintsSeen: string[];
  setHintSeen: (hintId: string) => void;

  focusView: boolean;
  setFocusView: (focusView: boolean) => void;

  /** The input picked for recordings; null for the browser's default. */
  microphoneId: string | null;
  setMicrophoneId: (microphoneId: string) => void;
}

const browserMode = globalThis.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';

const initStore = {
  mode: browserMode,
  theme: 'none',
  contrast: 'system',
  publicAlertsSeen: [],
  hintsSeen: [],
  focusView: false,
  microphoneId: null,
} satisfies Partial<UIStoreState>;

/** UI store for state that identifies no user. */
export const useUIStore = create<UIStoreState>()(
  devtools(
    persist(
      immer((set, get) => ({
        ...initStore,
        setMode: (mode) => {
          if (mode !== get().mode) set({ mode });
        },
        setTheme: (theme) => {
          if (theme !== get().theme) set({ theme });
        },
        setContrast: (contrast) => {
          if (contrast !== get().contrast) set({ contrast });
        },
        setPublicAlertSeen: (alertId) => {
          if (get().publicAlertsSeen.includes(alertId)) return;
          set((state) => {
            state.publicAlertsSeen.push(alertId);
          });
        },
        setHintSeen: (hintId) => {
          if (get().hintsSeen.includes(hintId)) return;
          set((state) => {
            state.hintsSeen.push(hintId);
          });
        },
        setFocusView: (focusView) => {
          if (focusView !== get().focusView) set({ focusView });
        },
        setMicrophoneId: (microphoneId) => {
          if (microphoneId !== get().microphoneId) set({ microphoneId });
        },
      })),
      {
        version: 1,
        name: `${appConfig.slug}-ui`,
        partialize: (state) => ({
          mode: state.mode,
          theme: state.theme,
          contrast: state.contrast,
          publicAlertsSeen: state.publicAlertsSeen,
          hintsSeen: state.hintsSeen,
          microphoneId: state.microphoneId,
        }),
        storage: createJSONStorage(() => (memoryBoot || isEmbedded ? memoryStorage(localStorage) : localStorage)),
      },
    ),
    { enabled: isDebugMode, name: 'ui store' },
  ),
);

export { useUIStore as uiStore };
