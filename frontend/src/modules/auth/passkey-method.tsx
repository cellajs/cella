// review:unreviewed

import { useMutation } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { type SignInWithPasskeyResponse, signInWithPasskey } from 'sdk';
import { ApiError, isNetworkError } from '~/lib/api';
import { getPasskeyVerifyCredential } from '~/modules/auth/passkey-credentials';
import { useNavigateAfterAuth } from '~/modules/auth/post-auth-redirect';
import type { PasskeyVerifyPurpose } from '~/modules/auth/types';
import { toaster } from '~/modules/common/toaster/toaster';

export function usePasskeySignIn(purpose: PasskeyVerifyPurpose) {
  const { t } = useTranslation();
  const navigate = useNavigate();

  const navigateAfterAuth = useNavigateAfterAuth();

  const { mutate } = useMutation<SignInWithPasskeyResponse, ApiError | Error>({
    mutationFn: async () => {
      const body = await getPasskeyVerifyCredential({ purpose });
      return await signInWithPasskey({ body });
    },
    onSuccess: navigateAfterAuth,
    onError: (error) => {
      if (purpose === 'mfa' && error instanceof ApiError) {
        void navigate({ to: '/error', search: { error: error.type, severity: error.severity } });
      }
      // The global handler toasts a rejection and a request without a response; the browser's own failure (a cancelled prompt) is left
      if (purpose === 'authentication' && !(error instanceof ApiError) && !isNetworkError(error))
        toaster.error(t('error:passkey_verification_failed'));
    },
  });

  return () => mutate();
}
