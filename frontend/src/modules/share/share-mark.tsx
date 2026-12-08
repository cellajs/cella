import { Link2Icon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { type ShareMarkFields, shareStatus } from '~/modules/share/share-status';
import { cn } from '~/utils/cn';
import { dateShort } from '~/utils/date-short';

/** A row's share in a table cell: until when its link opens it, or that the share ended; nothing while not shared. */
export function ShareMark({ row }: { row: ShareMarkFields }) {
  const { t } = useTranslation();
  const status = shareStatus(row);
  if (status === 'none') return null;

  const label =
    status === 'ended' ? t('c:share.ended') : row.shareEndsAt ? t('c:share.until', { date: dateShort(row.shareEndsAt, 'day') }) : t('c:shared');

  return (
    <span className={cn('inline-flex min-w-0 items-center gap-2', status === 'ended' && 'text-muted-foreground')}>
      <Link2Icon className="text-faint-foreground shrink-0" />
      <span className="truncate">{label}</span>
    </span>
  );
}
