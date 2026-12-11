// review status:unreviewed

import { useParams, useSearch } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { AuthHeader } from '~/modules/auth/auth-header';
import { LegalNotice } from '~/modules/auth/legal-notice';

export function EmailVerificationPage() {
  const { t } = useTranslation();

  const { reason } = useParams({ from: '/_public/auth/email-verification/$reason' });
  const { provider } = useSearch({ from: '/_public/auth/email-verification/$reason' });

  return (
    <>
      <AuthHeader title={t('c:almost_there')} description={t(`c:request_verification.${reason}.text`, { provider })} />

      {reason === 'signup' && <LegalNotice mode="verify" />}
    </>
  );
}
