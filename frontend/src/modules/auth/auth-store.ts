// review status:unreviewed

import { create } from 'zustand';
import type { AuthStep } from '~/modules/auth/types';

export type MagicLinkMode = 'signin' | 'signup' | 'neutral';

interface AuthStoreState {
  step: AuthStep;
  /** Empty until the visitor gives an address. */
  email: string;
  /** Neutral step for an unrecognized address without magic links; `useRestrictedMode` adds the limited-IP case. */
  restrictedMode: boolean;
  /** Set by an in-page sign-in: the auth pages show a spinner until the route changes. */
  signedIn: boolean;
  /** The flow that sent the link; `neutral` when the page cannot tell whether the address has an account. */
  magicLinkMode: MagicLinkMode;
  /** True when the visitor answers the invitation with an account other than the invited address. */
  inviteOtherAccount: boolean;
}

interface AuthStoreActions {
  setStep: (step: AuthStep, email: string) => void;
  setRestrictedMode: (restrictedMode: boolean) => void;
  setSignedIn: (signedIn: boolean) => void;
  setMagicLinkSent: (email: string, magicLinkMode: MagicLinkMode) => void;
  setInviteOtherAccount: (inviteOtherAccount: boolean) => void;
  reset: () => void;
}

const initStore: AuthStoreState = {
  step: 'checkEmail',
  email: '',
  restrictedMode: false,
  signedIn: false,
  magicLinkMode: 'signin',
  inviteOtherAccount: false,
};

export const useAuthStore = create<AuthStoreState & AuthStoreActions>((set) => ({
  ...initStore,
  setStep: (step, email) => set({ step, email }),
  setRestrictedMode: (restrictedMode) => set({ restrictedMode }),
  setSignedIn: (signedIn) => set({ signedIn }),
  setMagicLinkSent: (email, magicLinkMode) => set({ step: 'magicLinkSent', email, magicLinkMode }),
  setInviteOtherAccount: (inviteOtherAccount) => set({ inviteOtherAccount }),
  reset: () => set(initStore),
}));

export { useAuthStore as authStore };
