// review:unreviewed

import { queryOptions, skipToken, useMutation, useQuery } from '@tanstack/react-query';
import { useNavigate, useSearch } from '@tanstack/react-router';
import {
  type GetRedeemedLinkData,
  getAuthHealth,
  getHeldMagicLink,
  getMfaChallenge,
  getRedeemedLink,
  getSsoEntry,
  type RedeemLinkTokenData,
  redeemLinkToken,
  sendMagicLink,
} from 'sdk';
import { ApiError } from '~/lib/api';
import { type MagicLinkMode, useAuthStore } from '~/modules/auth/auth-store';
import { decideConsent, getConsentDetails } from '~/modules/auth/oauth-interaction';
import { invitationResumePath } from '~/modules/auth/post-auth-redirect';
import { withStepUp } from '~/modules/auth/step-up';

type RedeemableTokenKind = GetRedeemedLinkData['path']['kind'];

const authKeys = {
  health: ['auth', 'health'] as const,
  token: (kind: RedeemableTokenKind, tokenId?: string) => ['auth', 'token', kind, tokenId] as const,
  heldMagicLink: ['auth', 'magic', 'held'] as const,
  mfaChallenge: ['auth', 'mfa', 'challenge'] as const,
  ssoEntry: (connectionId?: string) => ['auth', 'sso-entry', connectionId] as const,
  consent: { details: (uid: string) => ['auth', 'consent', uid] as const, decide: ['auth', 'consent', 'decide'] as const },
  redeemLink: ['auth', 'redeem-link'] as const,
};

// Abort at the timeout, so a down backend never hangs on the browser default.
const healthTimeoutMs = 20000;

/** For a page that says a failure in place: only a rate limit's wait still needs the toast. */
const isNotRateLimit = (error: ApiError) => error.status !== 429;

export const authHealthQueryOptions = queryOptions({
  queryKey: authKeys.health,
  queryFn: ({ signal }) => getAuthHealth({ signal: AbortSignal.any([signal, AbortSignal.timeout(healthTimeoutMs)]) }),
  staleTime: 0,
  refetchOnMount: 'always',
  meta: { suppressGlobalErrorToast: isNotRateLimit },
});

/** Never persisted: the token may name another address than the one signed in here. */
export const redeemedLinkQueryOptions = (kind: RedeemableTokenKind, tokenId?: string) =>
  queryOptions({
    queryKey: authKeys.token(kind, tokenId),
    queryFn: tokenId ? ({ signal }) => getRedeemedLink({ path: { kind, id: tokenId }, signal }) : skipToken,
    gcTime: 0,
    meta: { persist: false },
  });

/** The invitation in hand while its invitee signs in with another account. Cache-only: the authenticate page reads the token. */
export function useOtherAccountInvitation() {
  const { tokenId } = useSearch({ from: '/_public/auth/authenticate' });
  const inviteOtherAccount = useAuthStore((state) => state.inviteOtherAccount);
  const { data } = useQuery({ ...redeemedLinkQueryOptions('invitation', tokenId), enabled: false });
  return inviteOtherAccount ? data?.invitation : undefined;
}

/** Never persisted: the held link may sign in to another account than the one signed in here. */
export const heldMagicLinkQueryOptions = queryOptions({
  queryKey: authKeys.heldMagicLink,
  queryFn: ({ signal }) => getHeldMagicLink({ signal }),
  meta: { persist: false, suppressGlobalErrorToast: isNotRateLimit },
});

/** The MFA route refetches this per visit and redirects when no challenge is pending, hence no toast. */
export const mfaChallengeQueryOptions = queryOptions({
  queryKey: authKeys.mfaChallenge,
  queryFn: ({ signal }) => getMfaChallenge({ signal }),
  staleTime: Number.POSITIVE_INFINITY,
  meta: { persist: false, suppressGlobalErrorToast: true },
});

/** What an institution's entry page shows; public by the connection id. */
export const ssoEntryQueryOptions = (connectionId?: string) =>
  queryOptions({
    queryKey: authKeys.ssoEntry(connectionId),
    queryFn: connectionId ? ({ signal }) => getSsoEntry({ path: { connectionId }, signal }) : skipToken,
  });

/** Bound to one interaction, gone when it is answered: never persisted. */
export const consentDetailsQueryOptions = (uid: string) =>
  queryOptions({
    queryKey: authKeys.consent.details(uid),
    queryFn: () => getConsentDetails(uid),
    staleTime: Number.POSITIVE_INFINITY,
    meta: { persist: false, suppressGlobalErrorToast: true },
  });

export const useDecideConsentMutation = (uid: string) =>
  useMutation({
    mutationKey: authKeys.consent.decide,
    mutationFn: (accept: boolean) => (accept ? withStepUp(() => decideConsent(uid, true)) : decideConsent(uid, false)),
    onSuccess: ({ redirectUrl }) => window.location.assign(redirectUrl),
  });

/** Emails a magic link; the server decides whether the link signs in or signs up. */
export const useSendMagicLinkMutation = () => {
  const navigate = useNavigate();
  const { tokenId, redirect } = useSearch({ from: '/_public/auth/authenticate' });
  const setMagicLinkSent = useAuthStore((state) => state.setMagicLinkSent);

  return useMutation({
    // An invitation in hand: the magic link returns here, so it can be confirmed as the account signed in to.
    mutationFn: ({ email }: { email: string; mode: MagicLinkMode }) =>
      sendMagicLink({ body: { email, redirectPath: tokenId ? invitationResumePath(tokenId) : redirect } }),
    onSuccess: (_, { email, mode }) => setMagicLinkSent(email, mode),
    // An address an institution governs sends no link: its entry page takes over, keeping the redirect.
    onError: (error) => {
      const connectionId = error instanceof ApiError && error.type === 'sso_required' ? error.connectionId : undefined;
      if (typeof connectionId !== 'string') return;
      void navigate({ to: '/auth/sso/$connectionId', params: { connectionId }, search: redirect ? { redirect } : {}, replace: true });
    },
  });
};

export const useRedeemHeldLinkMutation = () =>
  useMutation({
    mutationKey: authKeys.redeemLink,
    mutationFn: (kind: RedeemLinkTokenData['path']['kind']) => redeemLinkToken({ path: { kind } }),
    onSuccess: ({ redirectUrl }) => window.location.assign(redirectUrl),
    meta: { suppressGlobalErrorToast: true },
  });
