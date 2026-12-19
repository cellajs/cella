// review:unreviewed

import { GlobeClockIcon, GlobeIcon, GlobeOffIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { type ShareFields, shareStatus } from '~/modules/share/share-status';
import { cn } from '~/utils/cn';
import { dateShort } from '~/utils/format-date';

/** A globe beside a row's name while its share runs, struck once it ended; a grid shows its label as a tooltip. */
export function ShareStatusIcon({ row }: { row: ShareFields }) {
  const { t } = useTranslation();
  const status = shareStatus(row);
  if (status === 'none') return null;

  // `ended` holds only for a row with an end.
  const date = row.shareEndsAt ? dateShort(row.shareEndsAt, 'day') : null;
  const label = date ? t(status === 'ended' ? 'c:share.ended_on' : 'c:share.anyone_until', { date }) : t('c:share.anyone');
  const Icon = status === 'ended' ? GlobeOffIcon : date ? GlobeClockIcon : GlobeIcon;

  return (
    <span role="img" aria-label={label} data-tooltip="true" data-tooltip-content={label} className="inline-flex shrink-0">
      <Icon className={cn('size-4', status === 'ended' ? 'text-muted-foreground' : 'text-success')} />
    </span>
  );
}
