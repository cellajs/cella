// review:unreviewed

import { KeyRoundIcon, UnplugIcon } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ApiKey, ServiceAccount } from 'sdk';
import { lowercaseLabel } from 'shared/i18n-text';
import { DeleteForm } from '~/modules/common/confirm/delete-form';
import { TileConfirm } from '~/modules/common/confirm/tile-confirm';
import { ExpandableTile, ExpandableTileDetail } from '~/modules/common/expandable-tile';
import { NamedText } from '~/modules/common/named-text';
import { RelativeDate } from '~/modules/common/relative-date';
import { ScopeBadges } from '~/modules/common/scope-badges';
import { SecretBox } from '~/modules/common/secret-box';
import type { StatusDotVariant } from '~/modules/common/status-dot';
import { useRevokeApiKeyMutation } from '~/modules/service-accounts/query';
import { Button } from '~/modules/ui/button';
import { TileWriterDetails } from '~/modules/user/tile-writer-details';
import type { QueryOrgContext } from '~/query/types';
import { dateShort } from '~/utils/format-date';

export const isEndedKey = (apiKey: ApiKey) =>
  apiKey.revokedAt !== null || (apiKey.expiresAt !== null && new Date(apiKey.expiresAt).getTime() <= Date.now());

/** When the key stopped or will stop authenticating; null when it has neither a revocation nor an expiry. */
export const keyEndedAt = (apiKey: ApiKey) => apiKey.revokedAt ?? apiKey.expiresAt;

const statusVariants = { new: 'success', active: 'info', disabled: 'muted', expired: 'muted', revoked: 'muted' } as const satisfies Record<
  string,
  StatusDotVariant
>;

interface ApiKeyTileProps {
  apiKey: ApiKey;
  account: ServiceAccount;
  path: QueryOrgContext;
  /** The plaintext, for a key created in this visit. */
  secret?: string;
  /** Shows the account's last use, recorded per account; true only on the account's newest active key. */
  showActivity?: boolean;
}

export function ApiKeyTile({ apiKey, account, path, secret, showActivity }: ApiKeyTileProps) {
  const { t, i18n } = useTranslation();
  const { mutate: revoke, isPending } = useRevokeApiKeyMutation();
  // A revoke cannot be undone and stops everything that uses the key: the panel asks first.
  const [confirming, setConfirming] = useState(false);

  const status = keyStatus(apiKey, account, !!secret);
  const ended = !(status === 'new' || status === 'active' || status === 'disabled');
  const endedAt = ended ? keyEndedAt(apiKey) : null;
  const maskedKey = `${apiKey.prefix}…${apiKey.last4}`;

  let meta: ReactNode = <span className="font-mono text-xs">{maskedKey}</span>;
  if (endedAt) meta = dateShort(endedAt);
  else if (showActivity) {
    meta = account.lastSeenAt ? (
      <>
        {lowercaseLabel(t('c:last_used'), i18n.language)} <RelativeDate date={account.lastSeenAt} />
      </>
    ) : (
      lowercaseLabel(t('c:never_used'), i18n.language)
    );
  }

  return (
    <ExpandableTile
      value={apiKey.id}
      icon={<KeyRoundIcon />}
      title={apiKey.name}
      status={{ variant: statusVariants[status], label: t(`c:${status}`) }}
      meta={meta}
      lead={
        secret && (
          <div className="flex flex-col gap-2">
            <SecretBox value={secret} />
            <p className="text-muted-foreground text-sm">{t('c:api_key.text')}</p>
          </div>
        )
      }
      details={
        <>
          {status !== 'new' && (
            <ExpandableTileDetail label={t('c:api_key')}>
              <span className="font-mono text-xs">{maskedKey}</span>
            </ExpandableTileDetail>
          )}
          {/* One-step create gives the account its API key's name: the account's name shows only when it differs */}
          {account.name !== apiKey.name && <ExpandableTileDetail label={t('c:service_account')}>{account.name}</ExpandableTileDetail>}
          <ExpandableTileDetail label={t('c:role')}>{t(`c:${account.role}`)}</ExpandableTileDetail>
          {!apiKey.revokedAt && apiKey.expiresAt && (
            <ExpandableTileDetail label={t(ended ? 'c:expired' : 'c:expires_at')}>{dateShort(apiKey.expiresAt)}</ExpandableTileDetail>
          )}
          <ExpandableTileDetail label={t('c:access')} wide>
            <ScopeBadges scopes={apiKey.scopes} />
          </ExpandableTileDetail>
          <TileWriterDetails byLabel={t('c:created_by')} by={apiKey.createdBy} atLabel={t('c:created_at')} at={apiKey.createdAt} />
          <TileWriterDetails byLabel={t('c:revoked_by')} by={apiKey.revokedBy} atLabel={t('c:revoked')} at={apiKey.revokedAt} />
        </>
      }
      actions={
        !ended &&
        (confirming ? (
          <TileConfirm title={<NamedText i18nKey="c:confirm.revoke_api_key" name={apiKey.name} />}>
            <DeleteForm
              label="c:revoke"
              icon={UnplugIcon}
              loading={isPending}
              onConfirm={() => revoke({ path: { ...path, serviceAccountId: account.id, apiKeyId: apiKey.id } })}
              onCancel={() => setConfirming(false)}
            />
          </TileConfirm>
        ) : (
          <Button variant="secondary" size="sm" className="max-sm:w-full" onClick={() => setConfirming(true)}>
            <UnplugIcon />
            {t('c:revoke')}
          </Button>
        ))
      }
    />
  );
}

function keyStatus(apiKey: ApiKey, account: ServiceAccount, isNew: boolean): keyof typeof statusVariants {
  if (apiKey.revokedAt) return 'revoked';
  if (isEndedKey(apiKey)) return 'expired';
  if (isNew) return 'new';
  return account.status === 'active' ? 'active' : 'disabled';
}

/** A service account without an active key, listed to keep an unused account in view. */
export function KeylessAccountTile({ account }: { account: ServiceAccount }) {
  const { t } = useTranslation();
  const keyless = t('c:no_resource_yet', { resource: t('c:api_key_other') });
  const active = account.status === 'active';

  return (
    <ExpandableTile
      value={account.id}
      icon={<KeyRoundIcon />}
      title={account.name}
      status={{ variant: 'muted', label: active ? keyless : t('c:disabled') }}
      meta={!active && keyless}
      details={
        <>
          <ExpandableTileDetail label={t('c:role')}>{t(`c:${account.role}`)}</ExpandableTileDetail>
          <ExpandableTileDetail label={t('c:last_used')}>
            {account.lastSeenAt ? <RelativeDate date={account.lastSeenAt} /> : t('c:never_used')}
          </ExpandableTileDetail>
          <TileWriterDetails byLabel={t('c:created_by')} by={account.createdBy} atLabel={t('c:created_at')} at={account.createdAt} />
        </>
      }
    />
  );
}
