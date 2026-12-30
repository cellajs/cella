// review:unreviewed

import { CalendarIcon, CopyIcon, GlobeIcon, GlobeLockIcon, LockIcon } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useBreakpointBelow } from '~/hooks/use-breakpoints';
import { useOnlineManager } from '~/hooks/use-online-manager';
import { CopiedIcon } from '~/modules/common/copied-icon';
import { InputTriggerButton } from '~/modules/common/form-fields/input-trigger-button';
import { OfflineNote } from '~/modules/common/offline-note';
import { toastOffline } from '~/modules/common/toaster/toaster';
import { useCopyToClipboard } from '~/modules/common/use-copy-to-clipboard';
import { linkCopiedKey, type ShareFields, useShareStatus } from '~/modules/share/share-status';
import { Button } from '~/modules/ui/button';
import { Calendar } from '~/modules/ui/calendar';
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from '~/modules/ui/input-group';
import { Label } from '~/modules/ui/label';
import { Popover, PopoverContent, PopoverTrigger } from '~/modules/ui/popover';
import { SegmentedControl, SegmentedControlItem } from '~/modules/ui/segmented-control';
import { cn } from '~/utils/cn';
import { dateShort } from '~/utils/format-date';
import { upperFirst } from '~/utils/upper-first';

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
  const endDate = dateShort(endsAt, 'day');
  const untilId = `share-until-${row.id}`;

  // The global handler reports a failed request
  const run = async (action: () => Promise<unknown>) => {
    setPicking(false);
    if (!isOnline) return toastOffline('c:offline.share');
    setPending(true);
    await action().catch(() => {});
    setPending(false);
  };

  const until = (
    <span className="flex min-w-0 items-center gap-2">
      <CalendarIcon className="text-muted-foreground" />
      {endDate ? upperFirst(endDate) : <span className="text-muted-foreground">{t('c:share.no_end')}</span>}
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
      <SegmentedControl
        aria-label={t('c:share.who_opens')}
        className="h-auto w-full"
        value={access}
        disabled={pending}
        onValueChange={(value: Access) => void run(value === 'anyone' ? () => share(null) : unshare)}
      >
        <SegmentedControlItem value="members" className="flex-auto justify-start gap-3 px-3 py-1.5">
          <LockIcon className="size-5 max-sm:hidden" />
          <AccessLabel name={t('c:share.who_people')} text={t('c:share.who_people.text')} />
        </SegmentedControlItem>
        <SegmentedControlItem value="anyone" className="flex-auto justify-start gap-3 px-3 py-1.5">
          <GlobeIcon className={cn('size-5 max-sm:hidden', access === 'anyone' && 'text-info')} />
          <AccessLabel name={t('c:share.who_anyone')} text={t('c:share.who_anyone.text')} />
        </SegmentedControlItem>
      </SegmentedControl>
      <OfflineNote>{t('c:offline.share')}</OfflineNote>

      {access === 'anyone' && (
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={untilId}>{t('c:until')}</Label>
          {isMobile ? (
            <>
              <InputTriggerButton id={untilId} disabled={pending} aria-expanded={picking} onClick={() => setPicking(!picking)}>
                {until}
              </InputTriggerButton>
              {/* Inline: a popover would open over the drawer's own sheet */}
              {picking && <div className="rounded-md border">{calendar}</div>}
            </>
          ) : (
            <Popover open={picking} onOpenChange={setPicking}>
              <PopoverTrigger render={<InputTriggerButton id={untilId} disabled={pending} />}>{until}</PopoverTrigger>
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

      <InputGroup>
        <InputGroupInput readOnly value={link} aria-label={t('c:link')} onFocus={({ target }) => target.select()} />
        <InputGroupAddon align="inline-end">
          <InputGroupButton
            size="icon-sm"
            aria-label={t('c:copy_resource', { resource: t('c:link') })}
            onClick={({ currentTarget }) => void copyToClipboard(link, currentTarget, t(linkCopiedKey(row)))}
          >
            <CopiedIcon copied={copied} icon={CopyIcon} />
          </InputGroupButton>
        </InputGroupAddon>
      </InputGroup>
    </div>
  );
}

/** A choice's name over what it means. */
function AccessLabel({ name, text }: { name: string; text: string }) {
  return (
    <span className="flex min-w-0 flex-col items-start text-left leading-tight">
      <span className="max-w-full truncate">{name}</span>
      <span className="text-muted-foreground text-xs font-normal whitespace-normal">{text}</span>
    </span>
  );
}
