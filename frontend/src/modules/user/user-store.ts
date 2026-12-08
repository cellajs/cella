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
import type { MeUser } from '~/modules/me/types';
import { uiStore } from '~/modules/ui/ui-store';

/** The `localStorage` key the store persists to, which every tab of the browser shares. */
export const userStorageKey = `${sharedNamePrefix}-user`;

/**
 * Where an embedded document keeps the store: nowhere but memory. Every frame of the app on the platform's page shares
 * its `localStorage`, and the user is whoever the API names for this frame's session.
 */
const memoryOnly: StateStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };

/**
 * Who a persisted value of the store names, each `null` when absent or unreadable. The default is what `localStorage`
 * holds now: another tab may have written it since this tab's memory last changed.
 */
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

/** Mirrors the stored contrast into the UI store, which applies it, so the choice survives sign-out and reaches the public pages. */
const mirrorContrast = (contrast?: User['contrast']) => uiStore.getState().setContrast(contrast ?? 'system');

interface UserStoreState {
  /** Current user. `null` while signed out; set by the authenticated route guard. */
  user: MeUser | null;
  isSystemAdmin: boolean;
  /** The last user signed in on this browser, kept after sign-out. */
  lastUser: Pick<MeUser, 'id' | 'email'> | null;
  /** The session `/me` last named: an anonymous one past `expiresAt` signs nobody in. */
  session: Me['session'] | null;
  /** Stores what `/me` answered in one write; also sets lastUser. */
  setMe: (me: Me) => void;
  /** Merges into the user; also sets lastUser. */
  updateUser: (user: User) => void;
  reset: () => void;
}

const initStore: Pick<UserStoreState, 'user' | 'isSystemAdmin' | 'lastUser' | 'session'> = {
  user: null,
  isSystemAdmin: false,
  lastUser: null,
  session: null,
};

export const useUserStore = create<UserStoreState>()(
  devtools(
    persist(
      immer((set) => ({
        ...initStore,
        updateUser: (user) => {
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
        reset: () => set(initStore),
      })),
      {
        // Version 2 renamed the user's name and language fields: an older stored state is dropped, and `/me` stores the user again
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

/** The signed-in user. Throws while signed out, so only components under the route guard may call it. */
export const useCurrentUser = (): MeUser => {
  const user = useUserStore((state) => state.user);
  if (!user) throw new Error(signedOutMessage);
  return user;
};

/** Imperative twin of {@link useCurrentUser}, for non-React code in authenticated flows. */
export const getCurrentUser = (): MeUser => {
  const { user } = useUserStore.getState();
  if (!user) throw new Error(signedOutMessage);
  return user;
};
