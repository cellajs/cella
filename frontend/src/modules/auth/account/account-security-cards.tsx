// review:unreviewed

import { onlineManager, useMutation, useQuery, useSuspenseQuery } from '@tanstack/react-query';
import { useSearch } from '@tanstack/react-router';
import { BuildingIcon, InfoIcon, MailIcon, UnplugIcon } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { type MeAuth, startSsoAddIdentity } from 'sdk';
import { appConfig, isAuthMethodEnabled } from 'shared';
import { MfaSwitch } from '~/modules/auth/account/mfa-switch';
import { PasskeysList } from '~/modules/auth/account/passkeys-list';
import { meAuthQueryOptions, type SignInPath, useDeleteSignInPathMutation } from '~/modules/auth/account/query';
import { SessionsList } from '~/modules/auth/account/sessions-list';
import { Totp } from '~/modules/auth/account/totp';
import { ssoEntryQueryOptions } from '~/modules/auth/query';
import { ssoStartUrl } from '~/modules/auth/sso-method';
import { withStepUp } from '~/modules/auth/step-up';
import { ExpandableTile, ExpandableTileDetail } from '~/modules/common/expandable-tile';
import { toastOffline } from '~/modules/common/toaster/toaster';
import { ToolCard } from '~/modules/common/tool-card';
import { Accordion } from '~/modules/ui/accordion';
import { Alert, AlertDescription } from '~/modules/ui/alert';
import { Badge } from '~/modules/ui/badge';
import { Button } from '~/modules/ui/button';
import { HelpText } from '~/modules/ui/help-toggle';
import { useCurrentUser } from '~/modules/user/user-store';
import { dateShort } from '~/utils/format-date';

export function AccountSessionsCard() {
  const { t } = useTranslation();

  return (
    <ToolCard title="c:sessions" description={t('c:sessions.text', { days: appConfig.retention.signInRecordDays })}>
      <SessionsList />
    </ToolCard>
  );
}

/** Removes an institution identity or an address after a step-up, with what else the removal ends. */
function RemoveSignInPath({ path, label }: { path: SignInPath; label: string }) {
  const { t } = useTranslation();
  const { mutate, isPending } = useDeleteSignInPathMutation();

  return (
    <>
      <Button
        variant="secondary"
        size="sm"
        className="max-sm:w-full"
        loading={isPending}
        onClick={() => (onlineManager.isOnline() ? mutate(path) : toastOffline('c:offline.remove_sign_in'))}
      >
        <UnplugIcon />
        {label}
      </Button>
      <p className="text-muted-foreground text-sm">{t('c:remove_signs_out.text')}</p>
    </>
  );
}

interface IdentityTileProps {
  icon: ReactNode;
  title: string;
  identity: MeAuth['institutions'][number]['identities'][number];
  /** The federation an institution's identity came through. */
  via?: string;
}

/** Labels an institution identity by the email its federation asserted last. */
function IdentityTile({ icon, title, identity, via }: IdentityTileProps) {
  const { t } = useTranslation();

  return (
    <ExpandableTile
      {...{ icon, title }}
      value={identity.id}
      meta={identity.email ?? t('c:added_on', { date: dateShort(identity.createdAt) })}
      actions={<RemoveSignInPath path={{ identityId: identity.id }} label={t('c:remove')} />}
      details={
        <>
          <ExpandableTileDetail label={t('c:added')}>{dateShort(identity.createdAt)}</ExpandableTileDetail>
          <ExpandableTileDetail label={t('c:last_used')}>
            {identity.lastUsedAt ? dateShort(identity.lastUsedAt) : t('c:never_used')}
          </ExpandableTileDetail>
          {via && <ExpandableTileDetail label={t('c:via')}>{via}</ExpandableTileDetail>}
        </>
      }
    />
  );
}

export function AccountAuthenticationCard() {
  const { t } = useTranslation();
  const user = useCurrentUser();
  const { data: authData } = useSuspenseQuery(meAuthQueryOptions());

  // An SSO recovery link identifies a connection in `addIdentity`, offered even before the user joins its organization.
  const { addIdentity } = useSearch({ from: '/_app/account' });
  const listed = authData.institutions.find((institution) => institution.connectionId === addIdentity);
  const { data: entry } = useQuery({ ...ssoEntryQueryOptions(addIdentity), enabled: !!addIdentity && !listed });
  const offered = entry?.status === 'active' ? { connectionId: entry.id, name: entry.institution.name, identities: [] } : undefined;
  const institutions = offered ? [...authData.institutions, offered] : authData.institutions;
  const toAdd = [listed, offered].find((institution) => institution?.identities.length === 0);

  // Kept in state for the spinner to outlast the mutation until the browser leaves.
  const [addingConnectionId, setAddingConnectionId] = useState<string | null>(null);

  // The backend pins the next sign-in's callback to this account: that sign-in links the identity.
  const { mutate: startAddIdentity } = useMutation({
    mutationFn: (_connectionId: string) => withStepUp(() => startSsoAddIdentity()),
    onMutate: (connectionId) => setAddingConnectionId(connectionId),
    onSuccess: (_data, connectionId) =>
      window.location.assign(ssoStartUrl({ connectionId }, { kind: 'add-identity', redirectPath: window.location.pathname + window.location.hash })),
    onError: () => setAddingConnectionId(null),
  });

  const addIdentityAt = (connectionId: string) => (onlineManager.isOnline() ? startAddIdentity(connectionId) : toastOffline('c:offline.add_sign_in'));

  return (
    <ToolCard title="c:authentication" description={t('c:authentication.text')}>
      <Accordion className="text-sm *:last:mb-0">
        {isAuthMethodEnabled('passkey') && isAuthMethodEnabled('totp') && (
          <>
            <HelpText content={t('c:mfa.text')} className="mb-3">
              <h3 className="text-sm font-medium">{t('c:mfa')}</h3>
              {!user.mfaRequired && (
                <Badge variant="success" soft className="max-sm:hidden">
                  {t('c:recommended')}
                </Badge>
              )}
            </HelpText>
            <MfaSwitch />
          </>
        )}

        {isAuthMethodEnabled('passkey') && <PasskeysList />}

        {isAuthMethodEnabled('totp') && (
          <>
            <HelpText content={t('c:totp.text')} className="mb-3">
              <h3 className="text-sm font-medium">{t('c:totp')}</h3>
            </HelpText>
            <Totp />
          </>
        )}

        {isAuthMethodEnabled('sso') && institutions.length > 0 && (
          <>
            <HelpText content={t('c:institution_accounts.text')} className="mb-3">
              <h3 className="text-sm font-medium">{t('c:institution_accounts')}</h3>
            </HelpText>
            {toAdd && (
              <Alert variant="info" className="mb-3">
                <InfoIcon />
                <AlertDescription>{t('c:add_institution_prompt.text', { institution: toAdd.name })}</AlertDescription>
              </Alert>
            )}
            <div className="mb-8 flex flex-col gap-2">
              {institutions.map((institution) => {
                const { connectionId, name, identities } = institution;
                return identities.length > 0 ? (
                  identities.map((identity) => (
                    <IdentityTile
                      key={identity.id}
                      icon={<BuildingIcon />}
                      title={name}
                      identity={identity}
                      via={'federation' in institution ? institution.federation.name : undefined}
                    />
                  ))
                ) : (
                  <Button
                    key={connectionId}
                    variant={connectionId === toAdd?.connectionId ? 'default' : 'secondary'}
                    className="max-w-full sm:self-start"
                    loading={addingConnectionId === connectionId}
                    onClick={() => addIdentityAt(connectionId)}
                  >
                    <BuildingIcon />
                    <span className="truncate">{t('c:add_institution', { institution: name })}</span>
                  </Button>
                );
              })}
            </div>
          </>
        )}

        {authData.secondaryEmails.length > 0 && (
          <>
            <HelpText content={t('c:secondary_emails.text')} className="mb-3">
              <h3 className="text-sm font-medium">{t('c:secondary_emails')}</h3>
            </HelpText>
            <div className="mb-8 flex flex-col gap-2">
              {authData.secondaryEmails.map(({ id, email, provenAt }) => (
                <ExpandableTile
                  key={id}
                  value={id}
                  icon={<MailIcon />}
                  title={email}
                  meta={t('c:added_on', { date: dateShort(provenAt) })}
                  actions={<RemoveSignInPath path={{ emailId: id }} label={t('c:remove')} />}
                />
              ))}
            </div>
          </>
        )}
      </Accordion>
    </ToolCard>
  );
}
