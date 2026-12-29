// review:unreviewed

import { useMutation } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { t } from 'i18next';
import { type SignInWithPasskeyResponse, type SignInWithTotpData, signInWithPasskey, signInWithTotp } from 'sdk';
import { ApiError, isNetworkError } from '~/lib/api';
import { getPasskeyVerifyCredential } from '~/modules/auth/methods/passkey-credentials';
import { useNavigateAfterAuth } from '~/modules/auth/post-auth-redirect';
import type { PasskeyVerifyPurpose } from '~/modules/auth/types';
import { toaster } from '~/modules/common/toaster/toaster';

/** Signs in with a passkey the browser asks for, as a first factor or to complete an MFA challenge. */
export function useSignInWithPasskeyMutation(purpose: PasskeyVerifyPurpose) {
  const navigate = useNavigate();
  const navigateAfterAuth = useNavigateAfterAuth();

  return useMutation<SignInWithPasskeyResponse, ApiError | Error, void>({
    mutationFn: async () => signInWithPasskey({ body: await getPasskeyVerifyCredential({ purpose }) }),
    onSuccess: navigateAfterAuth,
    onError: (error) => {
      if (purpose === 'mfa' && error instanceof ApiError) {
        void navigate({ to: '/error', search: { error: error.type, severity: error.severity } });
      }
      // The global handler toasts a rejection and a request without a response; the browser's own failure (a cancelled prompt) is left.
      if (purpose === 'authentication' && !(error instanceof ApiError) && !isNetworkError(error))
        toaster.error(t('error:passkey_verification_failed'));
    },
  });
}

/** Completes an MFA challenge with an authenticator app's code. */
export function useSignInWithTotpMutation() {
  const navigateAfterAuth = useNavigateAfterAuth();

  return useMutation({
    mutationFn: (body: SignInWithTotpData['body']) => signInWithTotp({ body }),
    onSuccess: navigateAfterAuth,
  });
}
