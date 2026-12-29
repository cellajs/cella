// review:unreviewed

import { onlineManager, useQuery } from '@tanstack/react-query';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { ArrowLeftIcon, FingerprintPatternIcon, TriangleAlertIcon } from 'lucide-react';
import { useEffect, useEffectEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { appConfig, isAuthMethodEnabled } from 'shared';
import { useDelayedFlag } from '~/hooks/use-delayed-flag';
import { ApiError, isNetworkError } from '~/lib/api';
import { authStore, useAuthStore } from '~/modules/auth/auth-store';
import { type AuthAlternative, AuthAlternatives } from '~/modules/auth/methods/auth-alternatives';
import { useSignInWithPasskeyMutation } from '~/modules/auth/methods/query';
import { useSsoAlternatives } from '~/modules/auth/methods/use-sso-alternatives';
import { resolvePostAuthRedirect } from '~/modules/auth/post-auth-redirect';
import { redeemedLinkQueryOptions, signInOfferQueryOptions } from '~/modules/auth/query';
import { ServerUnavailableAlert } from '~/modules/auth/server-unavailable-alert';
import { AcceptInvitationStep } from '~/modules/auth/steps/accept-invitation';
import { CheckEmailStep } from '~/modules/auth/steps/check-email';
import { InvitationStep } from '~/modules/auth/steps/invitation';
import { MagicLinkSentStep } from '~/modules/auth/steps/magic-link-sent';
import { SignInStep } from '~/modules/auth/steps/sign-in';
import { WaitlistStep } from '~/modules/auth/steps/waitlist';
import { Spinner } from '~/modules/common/spinner';
import { toaster } from '~/modules/common/toaster/toaster';
import { meQueryOptions } from '~/modules/me/query';
import { Alert, AlertDescription, AlertTitle } from '~/modules/ui/alert';
import { Button } from '~/modules/ui/button';
import { userStore, useUserStore } from '~/modules/user/user-store';
import { queryClient } from '~/query/query-client';

const offerSlowMs = 5000;

export function AuthenticatePage() {
  const { t } = useTranslation();
  const navigate = useNavigate();

  const { tokenId, redirect } = useSearch({ from: '/_public/auth/authenticate' });

  const lastUser = useUserStore((state) => state.lastUser);
  const step = useAuthStore((state) => state.step);
  const signedIn = useAuthStore((state) => state.signedIn);
  const inviteOtherAccount = useAuthStore((state) => state.inviteOtherAccount);

  // Cache-only: the route guard probes the session whenever a tokenId is present.
  const { data: signedInUser } = useQuery({ ...meQueryOptions(), enabled: false });

  // A signed-in user gets this page's own notice for a spent token. The global toast stays quiet for them.
  const tokenQuery = redeemedLinkQueryOptions('invitation', tokenId);
  const {
    data: tokenData,
    isLoading: isTokenLoading,
    error: tokenError,
  } = useQuery({ ...tokenQuery, meta: { ...tokenQuery.meta, suppressGlobalErrorToast: (error) => !!signedInUser && error.status === 401 } });

  const { data: signInOffer, isLoading: isOfferLoading, isError: isOfferError } = useQuery(signInOfferQueryOptions());

  const showSlowWarning = useDelayedFlag(isOfferLoading, offerSlowMs);

  const { mutate: signInWithPasskey } = useSignInWithPasskeyMutation('authentication');
  const sso = useSsoAlternatives(tokenData?.ssoConnectionId, signInOffer?.federations);
  // With sign-up closed the email step only signs in, and the other ways in say so.
  const verb = step === 'signIn' || (step === 'checkEmail' && !appConfig.has.selfRegistration) ? 'sign_in' : 'continue';

  // Opened offline, the guard missed the session check: it runs on reconnect, with retries while the network settles.
  useEffect(() => {
    if (tokenId) return;
    return onlineManager.subscribe((online) => {
      if (!online || userStore.getState().user) return;
      queryClient
        .query({ ...meQueryOptions(), staleTime: 'static', retry: (count, error) => count < 3 && isNetworkError(error), retryDelay: 1000 })
        .then(
          () => navigate({ to: resolvePostAuthRedirect(redirect), replace: true }),
          () => {},
        );
    });
  }, [tokenId, redirect, navigate]);

  useEffect(() => {
    if (step === 'magicLinkSent' || step === 'waitlist') return;

    if (lastUser?.email && !tokenId) return authStore.getState().setStep('signIn', lastUser.email);

    if (!tokenData?.email || inviteOtherAccount) return;
    authStore.getState().setStep('invitation', tokenData.email);
  }, [tokenData, lastUser, step, inviteOtherAccount, tokenId]);

  // Signed in, but the token is spent or expired: nothing to confirm.
  const nothingToConfirm = !!signedInUser && !!tokenId && !isTokenLoading && !tokenData;
  const leaveSpentLink = useEffectEvent(() => {
    if (tokenError instanceof ApiError && tokenError.status === 401) toaster.info(t('c:invite.link_spent'));
    void navigate({ to: appConfig.defaultRedirectPath, replace: true });
  });
  useEffect(() => {
    if (nothingToConfirm) leaveSpentLink();
  }, [nothingToConfirm]);

  if (isTokenLoading || isOfferLoading || signedIn || nothingToConfirm) {
    return (
      <>
        <Spinner size="lg" />
        {showSlowWarning && (
          <Alert variant="warning" className="soft-border-strong border-2">
            <TriangleAlertIcon />
            <AlertTitle>{t('c:server_unresponsive')}</AlertTitle>
            <AlertDescription>{t('c:server_unresponsive.text')}</AlertDescription>
          </Alert>
        )}
      </>
    );
  }

  if (signedInUser && tokenData) return <AcceptInvitationStep tokenData={tokenData} user={signedInUser} />;

  // The invitation step lays out its own ways in.
  const isSigningIn = ['checkEmail', 'signIn'].includes(step);

  // On the email step too: a synced passkey works in a browser that never signed in here.
  const passkeyWays: AuthAlternative[] =
    isSigningIn && isAuthMethodEnabled('passkey')
      ? [
          {
            id: 'passkey',
            icon: FingerprintPatternIcon,
            label: t('c:sign_in_with_resource', { resource: t('c:passkey') }),
            shortLabel: t('c:passkey'),
            onClick: () => signInWithPasskey(),
          },
        ]
      : [];
  const ssoWays = sso.institution ? [sso.institution, ...sso.federations] : sso.federations;

  return (
    <>
      {step === 'invitation' && tokenData && <InvitationStep tokenData={tokenData} federations={signInOffer?.federations} />}

      {step === 'checkEmail' && <CheckEmailStep />}

      {step === 'signIn' && <SignInStep />}

      {step === 'waitlist' && <WaitlistStep />}
      {step === 'magicLinkSent' && <MagicLinkSentStep emailEnabled={signInOffer?.emailEnabled} />}

      {isSigningIn && (
        <>
          <AuthAlternatives verb={verb} items={[...passkeyWays, ...ssoWays]} />
          {inviteOtherAccount && (
            <Button variant="glass" className="self-center" onClick={() => authStore.getState().setInviteOtherAccount(false)}>
              <ArrowLeftIcon />
              {t('c:back_to_resource', { resource: t('c:invitation') })}
            </Button>
          )}
        </>
      )}

      {isOfferError && <ServerUnavailableAlert />}
    </>
  );
}
