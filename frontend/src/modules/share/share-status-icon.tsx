// review:unreviewed

import { GlobeClockIcon, GlobeIcon, GlobeOffIcon } from 'lucide-react';
import { type ComponentProps, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import type { IconComponent } from '~/modules/common/icons/types';
import type { TriggerRef } from '~/modules/common/overlay/trigger-focus';
import { type ShareFields, shareStatus } from '~/modules/share/share-status';
import { Button } from '~/modules/ui/button';
import { cn } from '~/utils/cn';
import { dateShort } from '~/utils/format-date';

/** The icon of a row whose share runs, in a row menu or a search filter. */
export function SharedIcon({ className, ...props }: ComponentProps<IconComponent>) {
  return <GlobeIcon className={cn('text-info', className)} {...props} />;
}

interface ShareStatusIconProps {
  row: ShareFields;
  /** Opens the row's share dialog from the globe. */
  onOpen?: (triggerRef: TriggerRef) => void;
}

/** A globe beside a row's name while its share runs, struck once it ended; a grid shows its label as a tooltip. */
export function ShareStatusIcon({ row, onOpen }: ShareStatusIconProps) {
  const { t } = useTranslation();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const status = shareStatus(row);
  if (status === 'none') return null;

  // `ended` holds only for a row with an end.
  const date = row.shareEndsAt ? dateShort(row.shareEndsAt, 'day') : null;
  const label = date ? t(status === 'ended' ? 'c:share.ended_on' : 'c:share.anyone_until', { date }) : t('c:share.anyone');
  const Icon = status === 'ended' ? GlobeOffIcon : date ? GlobeClockIcon : GlobeIcon;
  const icon = <Icon className={cn('size-4', status === 'ended' ? 'text-muted-foreground' : 'text-info')} />;

  if (!onOpen) {
    return (
      <span role="img" aria-label={label} data-tooltip="true" data-tooltip-content={label} className="relative inline-flex shrink-0">
        {icon}
      </span>
    );
  }

  return (
    <Button
      ref={triggerRef}
      variant="ghost"
      size="icon-micro"
      // Out of the tab order: a focusable child takes the cell's focus, and the row menu opens the same dialog.
      tabIndex={-1}
      aria-haspopup="dialog"
      aria-label={label}
      data-tooltip="true"
      data-tooltip-content={label}
      // Above a link that covers the cell
      className="relative -m-1 shrink-0"
      onClick={() => onOpen(triggerRef)}
    >
      {icon}
    </Button>
  );
}
