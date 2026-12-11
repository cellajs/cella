// review status:unreviewed

import { useNavigate, useSearch } from '@tanstack/react-router';
import { appConfig } from 'shared';
import { safeRedirectPath } from 'shared/utils/safe-redirect-path';
import { authStore } from '~/modules/auth/auth-store';

/** After sign-in, the authenticate page with a `tokenId` shows the invitation's confirm step. */
export const invitationResumePath = (tokenId: string) => `/auth/authenticate?tokenId=${encodeURIComponent(tokenId)}`;

/** An invitation's `tokenId` wins; the backend validates the redirect path again before any 302. */
export function resolvePostAuthRedirect(redirect: string | undefined, tokenId?: string): string {
  if (tokenId) return invitationResumePath(tokenId);
  return safeRedirectPath(redirect) ?? appConfig.defaultRedirectPath;
}

/** Marks the sign-in first: no auth step shows while the route changes. */
export function useNavigateAfterAuth() {
  const navigate = useNavigate();
  const { redirect, tokenId } = useSearch({ strict: false });
  return () => {
    authStore.getState().setSignedIn(true);
    navigate({ to: resolvePostAuthRedirect(redirect, tokenId), replace: true });
  };
}
