// review:unreviewed

import { CalendarIcon, CopyIcon, GlobeIcon, GlobeLockIcon, LockIcon } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useBreakpointBelow } from '~/hooks/use-breakpoints';
import { useOnlineManager } from '~/hooks/use-online-manager';
import { CopiedIcon } from '~/modules/common/copied-icon';
import { FormActions } from '~/modules/common/form-fields/form-actions';
import { InputTriggerButton } from '~/modules/common/form-fields/input-trigger-button';
import { useCopyToClipboard } from '~/modules/common/use-copy-to-clipboard';
import { linkCopiedKey, type ShareFields, useShareStatus } from '~/modules/share/share-status';
import { Button } from '~/modules/ui/button';
import { Calendar } from '~/modules/ui/calendar';
import { Input } from '~/modules/ui/input';
import { Label } from '~/modules/ui/label';
import { Popover, PopoverContent, PopoverTrigger } from '~/modules/ui/popover';
import { SegmentedControl, SegmentedControlItem } from '~/modules/ui/segmented-control';
import { cn } from '~/utils/cn';
import { dateShort } from '~/utils/format-date';

type Access = 'members' | 'anyone';

interface ShareLinkFormProps {
  row: ShareFields & { id: string };
  /** The row's short link, which a share opens to whoever holds it. */
  link: string;
  /** `~share` with the end of the last day, or null for a share without an end. */
  share: (shareEndsAt: string | null) => Promise<unknown>;
  unshare: () => Promise<unknown>;
}

/** A share runs through its last day, to its end on this device's clock. */
const endOfDay = (day: Date) => new Date(day.getFullYear(), day.getMonth(), day.getDate(), 23, 59, 59, 999).toISOString();

/** Who opens the row's link and until when: each choice shares or ends the share as it is made. */
export function ShareLinkForm({ row, link, share, unshare }: ShareLinkFormProps) {
  const { t } = useTranslation();
  const isOnline = useOnlineManager();
  const isMobile = useBreakpointBelow('sm');
  const { copied, copyToClipboard } = useCopyToClipboard();
  const [pending, setPending] = useState(false);
  const [picking, setPicking] = useState(false);

  const status = useShareStatus(row);
  const access: Access = status === 'active' ? 'anyone' : 'members';
  const endsAt = status === 'active' ? row.shareEndsAt : null;
  const disabled = pending || !isOnline;
  const untilId = `share-until-${row.id}`;

  // The global handler reports a failed request
  const run = async (action: () => Promise<unknown>) => {
    setPending(true);
    setPicking(false);
    await action().catch(() => {});
    setPending(false);
  };

  const until = (
    <span className="flex min-w-0 items-center gap-2">
      <CalendarIcon className="text-muted-foreground" />
      {endsAt ? dateShort(endsAt, 'day') : <span className="text-muted-foreground">{t('c:share.no_end')}</span>}
    </span>
  );

  const calendar = (
    <div className="flex flex-col">
      <Calendar
        mode="single"
        selected={endsAt ? new Date(endsAt) : undefined}
        defaultMonth={endsAt ? new Date(endsAt) : undefined}
        disabled={{ before: new Date() }}
        onSelect={(day) => day && void run(() => share(endOfDay(day)))}
        className="mx-auto"
      />
      {endsAt && (
        <Button variant="ghost" size="sm" className="mx-3 mb-3" onClick={() => void run(() => share(null))}>
          {t('c:share.no_end')}
        </Button>
      )}
    </div>
  );

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1.5">
        <Label id={`share-access-${row.id}`}>{t('c:share.who_opens')}</Label>
        <SegmentedControl
          aria-labelledby={`share-access-${row.id}`}
          className="w-full"
          value={access}
          disabled={disabled}
          onValueChange={(value: Access) => void run(value === 'anyone' ? () => share(null) : unshare)}
        >
          <SegmentedControlItem value="members" className="flex-auto">
            <LockIcon className="max-sm:hidden" />
            <span className="truncate">{t('c:share.who_people')}</span>
          </SegmentedControlItem>
          <SegmentedControlItem value="anyone" className="flex-auto">
            <GlobeIcon className={cn('max-sm:hidden', access === 'anyone' && 'text-success')} />
            <span className="truncate">{t('c:share.who_anyone')}</span>
          </SegmentedControlItem>
        </SegmentedControl>
      </div>

      {access === 'anyone' && (
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={untilId}>{t('c:share.until')}</Label>
          {isMobile ? (
            <>
              <InputTriggerButton id={untilId} disabled={disabled} aria-expanded={picking} onClick={() => setPicking(!picking)}>
                {until}
              </InputTriggerButton>
              {/* Inline: a popover would open over the drawer's own sheet */}
              {picking && <div className="rounded-md border">{calendar}</div>}
            </>
          ) : (
            <Popover open={picking} onOpenChange={setPicking}>
              <PopoverTrigger render={<InputTriggerButton id={untilId} disabled={disabled} />}>{until}</PopoverTrigger>
              <PopoverContent className="w-auto overflow-hidden p-0" align="start">
                {calendar}
              </PopoverContent>
            </Popover>
          )}
        </div>
      )}

      {status === 'ended' && row.shareEndsAt && (
        <p className="text-foreground-soft inline-flex items-center gap-2 text-sm">
          <GlobeLockIcon className="text-muted-foreground shrink-0" />
          {t('c:share.ended_on', { date: dateShort(row.shareEndsAt, 'day') })}
        </p>
      )}

      <Input readOnly value={link} aria-label={t('c:link')} onFocus={({ target }) => target.select()} />
      <FormActions>
        <Button onClick={({ currentTarget }) => void copyToClipboard(link, currentTarget, t(linkCopiedKey(row)))}>
          <CopiedIcon copied={copied} icon={CopyIcon} />
          {t('c:copy_link')}
        </Button>
      </FormActions>
      {!isOnline && <p className="text-muted-foreground text-sm">{t('c:share.offline.text')}</p>}
    </div>
  );
}
