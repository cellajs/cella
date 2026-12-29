// review:unreviewed

import { useQuery } from '@tanstack/react-query';
import { useAuthStore } from '~/modules/auth/auth-store';
import { signInOfferQueryOptions } from '~/modules/auth/query';

/** Whether the auth steps take the neutral form: the browser went unrecognized, or the sign-in offer asks for it. */
export function useRestrictedMode() {
  const storeRestrictedMode = useAuthStore((state) => state.restrictedMode);
  // Cache-only: the authenticate page fetches the sign-in offer
  const { data: signInOffer } = useQuery({ ...signInOfferQueryOptions(), enabled: false });
  return storeRestrictedMode || !!signInOffer?.restrictedMode;
}
