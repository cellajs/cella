// review:unreviewed

import { KeyRoundIcon, UnplugIcon } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ApiKey, ServiceAccount } from 'sdk';
import { DeleteForm } from '~/modules/common/confirm/delete-form';
import { TileConfirm } from '~/modules/common/confirm/tile-confirm';
import { DateTooltip } from '~/modules/common/date-tooltip';
import { EntityAvatar } from '~/modules/common/entity-avatar';
import { ExpandableTile, ExpandableTileDetail } from '~/modules/common/expandable-tile';
import { NamedText } from '~/modules/common/named-text';
import { RelativeDate } from '~/modules/common/relative-date';
import { ScopeBadges } from '~/modules/common/scope-badges';
import { SecretBox } from '~/modules/common/secret-box';
import type { StatusDotVariant } from '~/modules/common/status-dot';
import { useRevokeApiKeyMutation } from '~/modules/service-accounts/query';
import { Button } from '~/modules/ui/button';
import { useOpenUserSheet } from '~/modules/user/use-open-user-sheet';
import type { QueryOrgContext } from '~/query/types';
import { dateShort } from '~/utils/format-date';

export const isEndedKey = (apiKey: ApiKey) =>
  apiKey.revokedAt !== null || (apiKey.expiresAt !== null && new Date(apiKey.expiresAt).getTime() <= Date.now());

/** When the key stopped or will stop authenticating; null when it has neither a revocation nor an expiry. */
export const keyEndedAt = (apiKey: ApiKey) => apiKey.revokedAt ?? apiKey.expiresAt;

const statusVariants = { new: 'success', active: 'info', disabled: 'muted', expired: 'warning', revoked: 'destructive' } as const satisfies Record<
  string,
  StatusDotVariant
>;

const keyStatus = (apiKey: ApiKey, account: ServiceAccount, isNew: boolean): keyof typeof statusVariants => {
  if (apiKey.revokedAt) return 'revoked';
  if (isEndedKey(apiKey)) return 'expired';
  if (isNew) return 'new';
  return account.status === 'active' ? 'active' : 'disabled';
};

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
  const { t } = useTranslation();
  const { mutate: revoke, isPending } = useRevokeApiKeyMutation();
  // A revoke cannot be undone and stops everything that uses the key: the panel asks first.
  const [confirming, setConfirming] = useState(false);

  const status = keyStatus(apiKey, account, !!secret);
  const ended = !(status === 'new' || status === 'active' || status === 'disabled');
  const maskedKey = `${apiKey.prefix}…${apiKey.last4}`;

  let meta: ReactNode = <span className="font-mono text-xs">{maskedKey}</span>;
  if (ended) meta = dateShort(keyEndedAt(apiKey));
  else if (showActivity && status !== 'new') {
    meta = account.lastSeenAt ? (
      <>
        {t('c:last_used').toLowerCase()} <RelativeDate date={account.lastSeenAt} />
      </>
    ) : (
      t('c:never_used').toLowerCase()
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
          <ExpandableTileDetail label={t('c:api_key')}>
            <span className="font-mono text-xs">{maskedKey}</span>
          </ExpandableTileDetail>
          {/* One-step create gives the account its API key's name: the account's name shows only when it differs */}
          {account.name !== apiKey.name && <ExpandableTileDetail label={t('c:service_account')}>{account.name}</ExpandableTileDetail>}
          <ExpandableTileDetail label={t('c:role')}>{t(`c:${account.role}`)}</ExpandableTileDetail>
          <ExpandableTileDetail label={t('c:access')}>
            <ScopeBadges scopes={apiKey.scopes} />
          </ExpandableTileDetail>
          {ended && <ExpandableTileDetail label={t(`c:${status}`)}>{dateShort(keyEndedAt(apiKey))}</ExpandableTileDetail>}
          {!ended && apiKey.expiresAt && <ExpandableTileDetail label={t('c:expires_at')}>{dateShort(apiKey.expiresAt)}</ExpandableTileDetail>}
          {apiKey.createdBy && (
            <ExpandableTileDetail label={t('c:created_by')}>
              <CreatedBy actor={apiKey.createdBy} />
            </ExpandableTileDetail>
          )}
          <ExpandableTileDetail label={t('c:created_at')}>
            <DateTooltip date={apiKey.createdAt}>
              <span>{dateShort(apiKey.createdAt)}</span>
            </DateTooltip>
          </ExpandableTileDetail>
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

/** A service account without an active key, listed to keep an unused account in view. */
export function KeylessAccountTile({ account }: { account: ServiceAccount }) {
  const { t } = useTranslation();

  return (
    <ExpandableTile
      value={account.id}
      icon={<KeyRoundIcon />}
      title={account.name}
      status={account.status === 'active' ? undefined : { variant: 'muted', label: t('c:disabled') }}
      meta={t('c:no_resource_yet', { resource: t('c:api_key_other') })}
      details={
        <>
          <ExpandableTileDetail label={t('c:role')}>{t(`c:${account.role}`)}</ExpandableTileDetail>
          <ExpandableTileDetail label={t('c:last_used')}>
            {account.lastSeenAt ? <RelativeDate date={account.lastSeenAt} /> : t('c:never_used')}
          </ExpandableTileDetail>
          {account.createdBy && (
            <ExpandableTileDetail label={t('c:created_by')}>
              <CreatedBy actor={account.createdBy} />
            </ExpandableTileDetail>
          )}
          <ExpandableTileDetail label={t('c:created_at')}>
            <DateTooltip date={account.createdAt}>
              <span>{dateShort(account.createdAt)}</span>
            </DateTooltip>
          </ExpandableTileDetail>
        </>
      }
    />
  );
}

function CreatedBy({ actor }: { actor: NonNullable<ApiKey['createdBy']> }) {
  const openProfile = useOpenUserSheet();

  const content = (
    <>
      <EntityAvatar entity={{ ...actor, entityType: 'user' }} className="size-5 shrink-0" />
      <span className="truncate">{actor.name}</span>
    </>
  );

  if (!openProfile) return <span className="inline-flex max-w-full items-center gap-1.5 text-sm whitespace-nowrap">{content}</span>;

  return (
    <button
      type="button"
      className="focus-effect active:press link-reveal inline-flex max-w-full items-center gap-1.5 rounded-md text-sm whitespace-nowrap"
      onClick={() => openProfile(actor.id)}
    >
      {content}
    </button>
  );
}
