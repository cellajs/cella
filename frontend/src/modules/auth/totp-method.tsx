// review status:unreviewed

import { useMutation } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { type SignInWithTotpData, signInWithTotp } from 'sdk';
import { OneTimeCodeForm } from '~/modules/auth/one-time-code-form';
import { useNavigateAfterAuth } from '~/modules/auth/post-auth-redirect';

export function TotpSignInForm({ onCancel }: { onCancel: () => void }) {
  const { t } = useTranslation();
  const navigateAfterAuth = useNavigateAfterAuth();

  const { mutate: totpSignIn, isPending } = useMutation({
    mutationFn: (body: SignInWithTotpData['body']) => signInWithTotp({ body }),
    onSuccess: navigateAfterAuth,
  });

  return <OneTimeCodeForm label={t('c:totp_verify')} onSubmit={totpSignIn} onCancel={onCancel} loading={isPending} layout="page" />;
}
