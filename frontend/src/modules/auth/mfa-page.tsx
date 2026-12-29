// review:unreviewed

import { useSuspenseQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { FingerprintPatternIcon, SmartphoneIcon } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { signOut } from 'sdk';
import { AuthEmailButton, AuthHeader } from '~/modules/auth/auth-header';
import { useAuthStore } from '~/modules/auth/auth-store';
import { AuthAlternatives } from '~/modules/auth/methods/auth-alternatives';
import { useSignInWithPasskeyMutation } from '~/modules/auth/methods/query';
import { TotpSignInForm } from '~/modules/auth/methods/totp-sign-in-form';
import { mfaChallengeQueryOptions } from '~/modules/auth/query';
import { Spinner } from '~/modules/common/spinner';
import { toaster } from '~/modules/common/toaster/toaster';
import { Button } from '~/modules/ui/button';
import { userStore } from '~/modules/user/user-store';

export function MfaPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();

  const { data: challenge } = useSuspenseQuery(mfaChallengeQueryOptions());
  const signedIn = useAuthStore((state) => state.signedIn);

  const [isTotpActive, setIsTotpActive] = useState(false);
  const { mutate: signInWithPasskey } = useSignInWithPasskeyMutation('mfa');

  const handleCancelMfa = async () => {
    await signOut().then(
      () => toaster.success(t('c:success.cancel_mfa')),
      (error) => console.error('Sign out failed:', error),
    );
    userStore.getState().reset();
    void navigate({ to: '/auth/authenticate', replace: true });
  };

  if (signedIn) return <Spinner size="lg" />;

  return (
    <>
      <AuthHeader title={t('c:mfa')} description={t('c:mfa_step.text')}>
        <AuthEmailButton email={challenge.email} onClick={handleCancelMfa} />
      </AuthHeader>

      {isTotpActive ? (
        <TotpSignInForm onCancel={() => setIsTotpActive(false)} />
      ) : (
        <>
          <Button size="block" onClick={() => signInWithPasskey()}>
            <FingerprintPatternIcon />
            <span className="truncate">{t('c:sign_in_with_resource', { resource: t('c:passkey') })}</span>
          </Button>
          <AuthAlternatives
            verb="sign_in"
            items={[
              {
                id: 'totp',
                icon: SmartphoneIcon,
                label: t('c:sign_in_with_resource', { resource: t('c:totp') }),
                onClick: () => setIsTotpActive(true),
              },
            ]}
          />
        </>
      )}
    </>
  );
}
