// review:unreviewed

import { LogOutIcon, ShieldCheckIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { appConfig, type FederationKey, isFederationKey } from 'shared';
import { DeviceTile } from '~/modules/auth/account/device-tile';
import type { Session } from '~/modules/auth/account/types';
import { CountryFlag } from '~/modules/common/country-flag';
import { ExpandableTileDetail } from '~/modules/common/expandable-tile';
import type { StatusDotVariant } from '~/modules/common/status-dot';
import { Badge } from '~/modules/ui/badge';
import { Button } from '~/modules/ui/button';
import { dateRelative, dateShort } from '~/utils/format-date';
import { regionName } from '~/utils/region-name';

export const isActiveSession = (session: Session) => session.revokedAt === null && new Date(session.expiresAt).getTime() > Date.now();

export const sessionEndedAt = (session: Session) => session.revokedAt ?? session.expiresAt;

const statuses = {
  current: { variant: 'success', endLabel: 'c:expires_at' },
  active: { variant: 'info', endLabel: 'c:expires_at' },
  expired: { variant: 'muted', endLabel: 'c:expired' },
  signed_out: { variant: 'muted', endLabel: 'c:signed_out' },
} as const satisfies Record<string, { variant: StatusDotVariant; endLabel: string }>;

const sessionStatus = (session: Session): keyof typeof statuses => {
  if (session.revokedAt !== null) return 'signed_out';
  if (!isActiveSession(session)) return 'expired';
  return session.current ? 'current' : 'active';
};

interface SessionTileProps {
  session: Session;
  isCurrentDevice?: boolean;
  /** Absent in the history list: a revoked or expired session has nothing left to revoke. */
  onRevoke?: (sessionIds: string[]) => void;
  loading?: boolean;
}

/** Federation keys the app declares; `never` for an app without federations, whose record keys are `string`. */
type DeclaredFederation = string extends FederationKey ? never : FederationKey;
const isDeclaredFederation = (method: string): method is DeclaredFederation => isFederationKey(method);

export function SessionTile({ session, isCurrentDevice, onRevoke, loading }: SessionTileProps) {
  const { t, i18n } = useTranslation();
  const authMethodLabel = (method: Session['authMethod']) => (isDeclaredFederation(method) ? appConfig.federations[method].name : t(`c:${method}`));

  const status = sessionStatus(session);
  const isActive = status === 'current' || status === 'active';
  const countryName = session.ipRegionCode ? regionName(session.ipRegionCode, i18n.language) : null;
  const when = isActive ? t('c:signed_in_relative', { time: dateRelative(session.createdAt) }).toLowerCase() : dateShort(sessionEndedAt(session));

  return (
    <DeviceTile
      value={session.id}
      device={session}
      status={{ variant: statuses[status].variant, label: t(`c:${status}`) }}
      badges={
        <>
          {session.kind === 'mfa' && (
            <span className="text-success flex shrink-0 items-center gap-1">
              <ShieldCheckIcon className="size-4" />
              <span className="text-xs font-medium max-sm:sr-only">{t('c:mfa_short')}</span>
            </span>
          )}
          {isCurrentDevice && <Badge variant="outline">{t('c:this_device')}</Badge>}
          {session.newDevice && !session.current && !isCurrentDevice && <Badge variant="warning">{t('c:new_device')}</Badge>}
        </>
      }
      meta={
        <>
          {session.ipRegionCode && (
            <>
              <CountryFlag countryCode={session.ipRegionCode} height={11} className="rounded-xs object-cover align-[-1px] opacity-80" />
              {' · '}
            </>
          )}
          {when}
        </>
      }
      details={
        <>
          <ExpandableTileDetail label={t('c:signed_in')}>{dateShort(session.createdAt)}</ExpandableTileDetail>
          <ExpandableTileDetail label={t(statuses[status].endLabel)}>{dateShort(sessionEndedAt(session))}</ExpandableTileDetail>
          {/* A plain sign-out is the status itself */}
          {session.revocationReason && session.revocationReason !== 'sign_out' && (
            <ExpandableTileDetail label={t('c:reason')}>{t(`c:revocation_reason.${session.revocationReason}`)}</ExpandableTileDetail>
          )}
          <ExpandableTileDetail label={t('c:auth_method')}>{authMethodLabel(session.authMethod)}</ExpandableTileDetail>
          {countryName && <ExpandableTileDetail label={t('c:country')}>{countryName}</ExpandableTileDetail>}
        </>
      }
      actions={
        status === 'active' &&
        onRevoke && (
          <Button variant="secondary" size="sm" className="max-sm:w-full" loading={loading} onClick={() => onRevoke([session.id])}>
            <LogOutIcon />
            {t('c:sign_out')}
          </Button>
        )
      }
    />
  );
}
