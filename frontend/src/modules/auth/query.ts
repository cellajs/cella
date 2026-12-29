// review:unreviewed

import { queryOptions, skipToken, useMutation, useQuery } from '@tanstack/react-query';
import { useNavigate, useSearch } from '@tanstack/react-router';
import {
  type CheckEmailData,
  checkEmail,
  type GetRedeemedLinkData,
  type GetRedeemedLinkResponse,
  getMfaChallenge,
  getPendingMagicLink,
  getRedeemedLink,
  getSignInOffer,
  getSsoEntry,
  type RedeemLinkTokenData,
  redeemLinkToken,
  sendMagicLink,
  sendSsoRecoveryLink,
} from 'sdk';
import { ApiError } from '~/lib/api';
import { authStore, type MagicLinkMode, useAuthStore } from '~/modules/auth/auth-store';
import { decideConsent, fetchConsentDetails } from '~/modules/auth/oauth/oauth-interaction';
import { invitationResumePath } from '~/modules/auth/post-auth-redirect';
import { withStepUp } from '~/modules/auth/step-up/step-up';

type RedeemableTokenKind = GetRedeemedLinkData['path']['kind'];

const authKeys = {
  signInOffer: ['auth', 'sign-in-offer'] as const,
  token: (kind: RedeemableTokenKind, tokenId?: string) => ['auth', 'token', kind, tokenId] as const,
  pendingMagicLink: ['auth', 'magic', 'pending'] as const,
  mfaChallenge: ['auth', 'mfa', 'challenge'] as const,
  ssoEntry: (connectionId?: string) => ['auth', 'sso-entry', connectionId] as const,
  consent: { details: (uid: string) => ['auth', 'consent', uid] as const, decide: ['auth', 'consent', 'decide'] as const },
  redeemLink: ['auth', 'redeem-link'] as const,
};

/** For a page that says a failure in place: only a rate limit's wait still needs the toast. */
const isNotRateLimit = (error: ApiError) => error.status !== 429;

export const signInOfferQueryOptions = () =>
  queryOptions({
    queryKey: authKeys.signInOffer,
    queryFn: ({ signal }) => getSignInOffer({ signal }),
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

/** Never persisted: the pending link may sign in to another account than the one signed in here. */
export const pendingMagicLinkQueryOptions = () =>
  queryOptions({
    queryKey: authKeys.pendingMagicLink,
    queryFn: ({ signal }) => getPendingMagicLink({ signal }),
    meta: { persist: false, suppressGlobalErrorToast: isNotRateLimit },
  });

/** The MFA route refetches this per visit and redirects when no MFA challenge is pending, hence no toast. */
export const mfaChallengeQueryOptions = () =>
  queryOptions({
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

/** Bound to one interaction, gone once it is decided: never persisted. */
export const consentDetailsQueryOptions = (uid: string) =>
  queryOptions({
    queryKey: authKeys.consent.details(uid),
    queryFn: () => fetchConsentDetails(uid),
    staleTime: Number.POSITIVE_INFINITY,
    meta: { persist: false, suppressGlobalErrorToast: true },
  });

export const useDecideConsentMutation = (uid: string) =>
  useMutation({
    mutationKey: authKeys.consent.decide,
    mutationFn: (accept: boolean) => (accept ? withStepUp(() => decideConsent(uid, true)) : decideConsent(uid, false)),
    onSuccess: ({ redirectUrl }) => window.location.assign(redirectUrl),
  });

/** Whether this browser signed in to the address before; one past its lookup budget (a 429) counts as unrecognized, without a toast. */
export const useCheckEmailMutation = () =>
  useMutation({
    mutationFn: async (body: CheckEmailData['body']) => {
      try {
        return await checkEmail({ body });
      } catch (error) {
        if (error instanceof ApiError && error.status === 429) return { recognized: false };
        throw error;
      }
    },
  });

/** Emails a magic link; the server decides whether the link signs in or signs up. */
export function useSendMagicLinkMutation() {
  const navigate = useNavigate();
  const { tokenId, redirect } = useSearch({ from: '/_public/auth/authenticate' });

  return useMutation({
    // An invitation in hand: the magic link returns here, so it can be confirmed as the account signed in to.
    mutationFn: ({ email }: { email: string; mode: MagicLinkMode }) =>
      sendMagicLink({ body: { email, redirectPath: tokenId ? invitationResumePath(tokenId) : redirect } }),
    onSuccess: (_, { email, mode }) => authStore.getState().setMagicLinkSent(email, mode),
    // An address an institution governs sends no link: its entry page takes over, keeping the redirect.
    onError: (error) => {
      const connectionId = error instanceof ApiError && error.type === 'sso_required' ? error.connectionId : undefined;
      if (typeof connectionId !== 'string') return;
      void navigate({ to: '/auth/sso/$connectionId', params: { connectionId }, search: redirect ? { redirect } : {}, replace: true });
    },
  });
}

/** Emails the invited address a magic link, for a signed-out visitor holding the invitation. */
export function useSendInviteeLinkMutation({ email, userId }: Pick<GetRedeemedLinkResponse, 'email' | 'userId'>) {
  const { redirect } = useSearch({ from: '/_public/auth/authenticate' });

  return useMutation({
    mutationFn: () => sendMagicLink({ body: { email, redirectPath: redirect } }),
    // A `userId` means an account holds the invited address by now: the link signs in.
    onSuccess: () => authStore.getState().setMagicLinkSent(email, userId ? 'signin' : 'signup'),
  });
}

/** Emails the sign-in link this browser may ask for once after a rejected institution sign-in. */
export function useSendSsoRecoveryLinkMutation() {
  const navigate = useNavigate();

  return useMutation({
    mutationFn: () => sendSsoRecoveryLink(),
    onSuccess: ({ email }) => {
      authStore.getState().setMagicLinkSent(email, 'signin');
      void navigate({ to: '/auth/authenticate', replace: true });
    },
  });
}

export const useRedeemHeldLinkMutation = () =>
  useMutation({
    mutationKey: authKeys.redeemLink,
    mutationFn: (kind: RedeemLinkTokenData['path']['kind']) => redeemLinkToken({ path: { kind } }),
    onSuccess: ({ redirectUrl }) => window.location.assign(redirectUrl),
    meta: { suppressGlobalErrorToast: true },
  });
