// review:unreviewed

import { useQuery } from '@tanstack/react-query';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import type { ConsentDetails } from 'shared/oauth-consent';
import { ApiError } from '~/lib/api';
import type { TKey } from '~/lib/i18n-locales';
import { AuthHeader } from '~/modules/auth/auth-header';
import { consentDetailsQueryOptions, useDecideConsentMutation } from '~/modules/auth/query';
import { ErrorNotice } from '~/modules/common/error-notice';
import { NamedText } from '~/modules/common/named-text';
import { ScopeBadges } from '~/modules/common/scope-badges';
import { Spinner } from '~/modules/common/spinner';
import { Button } from '~/modules/ui/button';

const rejectionLabels: Record<NonNullable<ConsentDetails['rejection']>, TKey> = {
  not_a_member: 'c:oauth_rejection.not_a_member',
  unregistered_clients_not_allowed: 'c:oauth_rejection.unregistered_clients_not_allowed',
  app_not_installed: 'c:oauth_rejection.app_not_installed',
};

export function OAuthConsentPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { uid } = useSearch({ from: '/_public/auth/consent' });

  const { data, error, isPending } = useQuery(consentDetailsQueryOptions(uid));
  const { mutate: decide, isPending: deciding, variables: accepting } = useDecideConsentMutation(uid);

  const unauthenticated = error instanceof ApiError && error.status === 401;
  useEffect(() => {
    if (!unauthenticated) return;
    const redirect = `/auth/consent?uid=${encodeURIComponent(uid)}`;
    void navigate({ to: '/auth/authenticate', search: { redirect }, replace: true });
  }, [unauthenticated, navigate, uid]);

  // An expired or unknown interaction is a response, not a wait.
  if (error && !unauthenticated) return <ErrorNotice error={error} boundary="auth" />;
  if (isPending || !data) return <Spinner size="lg" />;

  const { client, redirectHost, loopback, scopes, rejection, organization } = data;

  return (
    <>
      <AuthHeader
        image={client.logoUri && <img src={client.logoUri} alt="" className="size-14 rounded-md" loading="lazy" referrerPolicy="no-referrer" />}
        title={t('c:oauth_consent_header', { name: client.name })}
        description={t('c:oauth_consent.text', { name: client.name })}
      >
        <p className="text-sm">
          <NamedText i18nKey="c:oauth_consent_redirect.text" values={{ host: redirectHost }} />
        </p>
        {loopback && <p className="text-warning text-sm">{t('c:oauth_consent_loopback.text', { name: client.name })}</p>}
        {organization && <p className="text-sm">{t('c:oauth_consent_target.organization', { organization })}</p>}
      </AuthHeader>

      <div className="glass rounded-xl border p-3">
        <ScopeBadges scopes={scopes} withLabels />
      </div>

      {rejection ? (
        <p className="text-destructive text-center text-sm">{t(rejectionLabels[rejection])}</p>
      ) : (
        <p className="text-muted-foreground text-center text-xs">{t('c:oauth_consent_user.text', { name: data.user.name })}</p>
      )}

      <div className="flex flex-col gap-2">
        <Button size="block" loading={deciding && accepting} disabled={deciding || !!rejection} onClick={() => decide(true)}>
          {t('c:accept')}
        </Button>
        <Button variant="glass" size="block" loading={deciding && !accepting} disabled={deciding} onClick={() => decide(false)}>
          {t('c:cancel')}
        </Button>
      </div>
    </>
  );
}
