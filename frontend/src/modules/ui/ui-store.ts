// review status:unreviewed

import type { User } from 'sdk';
import { appConfig, type Theme } from 'shared';
import { create } from 'zustand';
import { createJSONStorage, devtools, persist } from 'zustand/middleware';
import { immer } from 'zustand/middleware/immer';
import { isDebugMode } from '~/env';
import { memoryBoot, memoryStorage } from '~/lib/memory-boot';

export type Mode = 'light' | 'dark';

/** `system` follows the browser's `prefers-contrast`. */
export type Contrast = User['contrast'];

interface UIStoreState {
  mode: Mode;
  setMode: (mode: Mode) => void;

  /** `'none'` keeps the default theme. */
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

  /** Hides non-essential UI; not persisted. */
  focusView: boolean;
  setFocusView: (focusView: boolean) => void;

  /** Kinds of open overlays; pull-to-refresh pauses while this list is not empty. */
  uiLocks: string[];
  lockUI: (source: string) => void;
  unlockUI: (source: string) => void;
}

// Guarded so tests in a node environment can import modules that reach this store
const browserMode = typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';

const initStore: Pick<UIStoreState, 'mode' | 'theme' | 'contrast' | 'publicAlertsSeen' | 'hintsSeen' | 'focusView' | 'uiLocks'> = {
  mode: browserMode,
  theme: 'none',
  contrast: 'system',
  publicAlertsSeen: [],
  hintsSeen: [],
  focusView: false,
  uiLocks: [],
};

/** UI store for state that identifies no user. */
export const useUIStore = create<UIStoreState>()(
  devtools(
    persist(
      immer((set) => ({
        ...initStore,
        setMode: (mode) =>
          set((state) => {
            state.mode = mode;
          }),
        setTheme: (theme) =>
          set((state) => {
            state.theme = theme;
          }),
        setContrast: (contrast) =>
          set((state) => {
            state.contrast = contrast;
          }),
        setPublicAlertSeen: (alertId) =>
          set((state) => {
            if (!state.publicAlertsSeen.includes(alertId)) state.publicAlertsSeen.push(alertId);
          }),
        setHintSeen: (hintId) =>
          set((state) => {
            if (!state.hintsSeen.includes(hintId)) state.hintsSeen.push(hintId);
          }),
        setFocusView: (focusView) =>
          set((state) => {
            state.focusView = focusView;
          }),
        lockUI: (source) =>
          set((state) => {
            if (!state.uiLocks.includes(source)) state.uiLocks.push(source);
          }),
        unlockUI: (source) =>
          set((state) => {
            const index = state.uiLocks.indexOf(source);
            if (index !== -1) state.uiLocks.splice(index, 1);
          }),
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
        }),
        storage: createJSONStorage(() => (memoryBoot ? memoryStorage(localStorage) : localStorage)),
      },
    ),
    { enabled: isDebugMode, name: 'ui store' },
  ),
);

export { useUIStore as uiStore };
