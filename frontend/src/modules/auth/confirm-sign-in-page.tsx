// review status:unreviewed

import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { LogInIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { appConfig } from 'shared';
import { ApiError } from '~/lib/api';
import { AuthHeader } from '~/modules/auth/auth-header';
import { heldMagicLinkQueryOptions } from '~/modules/auth/query';
import { ServerUnavailableAlert } from '~/modules/auth/server-unavailable-alert';
import { MiddleCut } from '~/modules/common/middle-cut';
import { NamedText } from '~/modules/common/named-text';
import { Spinner } from '~/modules/common/spinner';
import { Button } from '~/modules/ui/button';

/** A magic link opened in another browser signs in only on a click: a planted or scanned link signs nobody in. */
export function ConfirmSignInPage() {
  const { t } = useTranslation();

  const { data, isLoading, error } = useQuery(heldMagicLinkQueryOptions);

  if (isLoading) return <Spinner size="lg" />;

  // The route answers a 401 for a link that is gone: any other failure says nothing about the link.
  if (error instanceof ApiError && error.status === 401) {
    return (
      <>
        <AuthHeader title={t('c:confirm_sign_in_expired')} description={t('c:confirm_sign_in_expired.text')} />
        <Button size="block" render={<Link to="/auth/authenticate" replace />}>
          <LogInIcon />
          {t('c:sign_in')}
        </Button>
      </>
    );
  }

  if (!data) {
    return (
      <>
        <AuthHeader title={t('c:confirm_sign_in')} />
        <ServerUnavailableAlert />
      </>
    );
  }

  return (
    <>
      <AuthHeader title={t('c:confirm_sign_in')} description={<NamedText i18nKey="c:confirm_sign_in.text" values={{ email: data.email }} />} />
      <form method="post" action={`${appConfig.apiAuthUrl}/confirm-magic-link`}>
        <Button type="submit" size="block">
          <LogInIcon />
          <MiddleCut text={t('c:continue_as', { email: data.email })} />
        </Button>
      </form>
    </>
  );
}
