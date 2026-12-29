// review:unreviewed

import { useTranslation } from 'react-i18next';
import { OneTimeCodeForm } from '~/modules/auth/methods/one-time-code-form';
import { useSignInWithTotpMutation } from '~/modules/auth/methods/query';

export function TotpSignInForm({ onCancel }: { onCancel: () => void }) {
  const { t } = useTranslation();
  const { mutate: signIn, isPending } = useSignInWithTotpMutation();

  return <OneTimeCodeForm label={t('c:totp_verify')} onSubmit={signIn} onCancel={onCancel} loading={isPending} layout="page" />;
}
