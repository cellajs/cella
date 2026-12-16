// review:unreviewed

import i18n from 'i18next';
import type { Me, User } from 'sdk';
import { appConfig } from 'shared';
import { isRecord } from 'shared/utils/as-record';
import { create } from 'zustand';
import { createJSONStorage, devtools, persist, type StateStorage } from 'zustand/middleware';
import { immer } from 'zustand/middleware/immer';
import { isDebugMode } from '~/env';
import { isEmbedded, sharedNamePrefix } from '~/lib/embedded-context';
import { memoryBoot, memoryStorage } from '~/lib/memory-boot';
import { uiStore } from '~/modules/common/ui-store';
import type { MeUser } from '~/modules/me/types';

/** Every tab of the browser shares this `localStorage` key. */
export const userStorageKey = `${sharedNamePrefix}-user`;

/** An embedded document keeps the store in memory only: every frame of the app on the page shares `localStorage`. */
const memoryOnly: StateStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };

/** Without `value`, reads `localStorage` now: another tab may have written it after this tab's state last changed. */
export function storedUserIds(value?: string | null): { userId: string | null; lastUserId: string | null } {
  const idOf = (entry: unknown) => (isRecord(entry) && typeof entry.id === 'string' ? entry.id : null);
  try {
    const stored: unknown = JSON.parse((value === undefined ? localStorage.getItem(userStorageKey) : value) ?? 'null');
    const state = isRecord(stored) && isRecord(stored.state) ? stored.state : {};
    return { userId: idOf(state.user), lastUserId: idOf(state.lastUser) };
  } catch {
    return { userId: null, lastUserId: null };
  }
}

/** i18next emits languageChanged even for the current language, which re-renders every useTranslation consumer. */
const mirrorLanguage = (language?: User['languageCode']) => {
  const lng = language || appConfig.defaultLanguageCode;
  if (i18n.language !== lng) i18n.changeLanguage(lng);
};

/** The UI store applies the contrast and keeps it after sign-out and on the public pages. */
const mirrorContrast = (contrast?: User['contrast']) => uiStore.getState().setContrast(contrast ?? 'system');

interface UserStoreState {
  /** `null` while signed out; set by the authenticated route guard. */
  user: MeUser | null;
  isSystemAdmin: boolean;
  /** The last user signed in on this browser, kept after sign-out. */
  lastUser: Pick<MeUser, 'id' | 'email'> | null;
  /** The session `/me` last named; an anonymous session past `expiresAt` signs nobody in. */
  session: Me['session'] | null;
  setMe: (me: Me) => void;
  updateUser: (user: User) => void;
  /** Signs the user out of this browser and keeps `lastUser`; `reset` forgets both. */
  forgetUser: () => void;
  reset: () => void;
}

const initStore = {
  user: null,
  isSystemAdmin: false,
  lastUser: null,
  session: null,
} satisfies Partial<UserStoreState>;

export const useUserStore = create<UserStoreState>()(
  devtools(
    persist(
      immer((set, get) => ({
        ...initStore,
        updateUser: (user) => {
          // A save can answer after its session ended or another user took this browser: only the signed-in user's own row is stored.
          if (get().user?.id !== user.id) return;
          set((state) => ({ user: { ...state.user, ...user }, lastUser: { id: user.id, email: user.email } }));

          mirrorLanguage(user.languageCode);
          mirrorContrast(user.contrast);
        },
        setMe: ({ user, isSystemAdmin, session }) => {
          set((state) => {
            state.user = user;
            state.isSystemAdmin = isSystemAdmin;
            state.lastUser = { id: user.id, email: user.email };
            state.session = session;
          });

          mirrorLanguage(user.languageCode);
          mirrorContrast(user.contrast);
        },
        forgetUser: () => set({ user: null, isSystemAdmin: false, session: null }),
        reset: () => set(initStore),
      })),
      {
        // Version 2 renamed the name and language fields: an older state is dropped and `/me` stores the user again
        version: 2,
        migrate: () => ({}),
        name: userStorageKey,
        partialize: ({ user, isSystemAdmin, lastUser, session }) => ({ user, isSystemAdmin, lastUser, session }),
        storage: createJSONStorage(() => (memoryBoot ? memoryStorage() : isEmbedded ? memoryOnly : localStorage)),
      },
    ),
    { enabled: isDebugMode, name: 'user store' },
  ),
);

export { useUserStore as userStore };

const signedOutMessage =
  '[userStore] Read the signed-in user while signed out. Only authenticated routes may use it; ' +
  'read `useUserStore((state) => state.user)` and handle null elsewhere.';

/** Throws while signed out: only components under the route guard may call it. */
export const useCurrentUser = (): MeUser => {
  const user = useUserStore((state) => state.user);
  if (!user) throw new Error(signedOutMessage);
  return user;
};

export const getCurrentUser = (): MeUser => {
  const { user } = useUserStore.getState();
  if (!user) throw new Error(signedOutMessage);
  return user;
};
