// review:unreviewed

import { CopyIcon, GlobeClockIcon, GlobeIcon, GlobeOffIcon, LockIcon } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useOnlineManager } from '~/hooks/use-online-manager';
import { CopiedIcon } from '~/modules/common/copied-icon';
import { useCopyToClipboard } from '~/modules/common/use-copy-to-clipboard';
import { isPassedEndRefusal, linkCopiedKey, type ShareFields, useShareStatus } from '~/modules/share/share-status';
import { Button } from '~/modules/ui/button';
import { FieldDescription } from '~/modules/ui/field';
import { Input } from '~/modules/ui/input';
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from '~/modules/ui/input-group';
import { Label } from '~/modules/ui/label';
import { dateShort } from '~/utils/format-date';

interface ShareLinkFormProps {
  row: ShareFields & { id: string };
  /** The row's short link, which a share opens to whoever holds it. */
  link: string;
  /** `~share` with the end of the last day; without one the share has no end. */
  share: (shareEndsAt?: string) => Promise<unknown>;
  unshare: () => Promise<unknown>;
}

/** The local calendar day of `date`, in the format a date input reads. */
const inputDay = (date: Date) => new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);

/** The row's one link, who opens it, and the share that opens it to anyone. */
export function ShareLinkForm({ row, link, share, unshare }: ShareLinkFormProps) {
  const { t } = useTranslation();
  const isOnline = useOnlineManager();
  const { copied, copyToClipboard } = useCopyToClipboard();
  const [lastDay, setLastDay] = useState('');
  const [pending, setPending] = useState(false);

  const status = useShareStatus(row);
  const pastDay = lastDay !== '' && lastDay < inputDay(new Date());
  const disabled = pending || !isOnline;

  // The global handler reports a failed request except a passed end, which empties the day.
  const run = async (action: () => Promise<unknown>) => {
    setPending(true);
    await action().catch((error: unknown) => {
      if (isPassedEndRefusal(error)) setLastDay('');
    });
    setPending(false);
  };

  // The share ends when the chosen day ends on this device's clock.
  const shareRow = () => run(() => share(lastDay ? new Date(`${lastDay}T23:59:59.999`).toISOString() : undefined));

  return (
    <div className="flex flex-col gap-4">
      <InputGroup>
        <InputGroupInput readOnly value={link} aria-label={t('c:link')} onFocus={({ target }) => target.select()} />
        <InputGroupAddon align="inline-end">
          <InputGroupButton
            size="icon-xs"
            aria-label={t('c:copy_link')}
            onClick={({ currentTarget }) => void copyToClipboard(link, currentTarget, t(linkCopiedKey(row)))}
          >
            <CopiedIcon copied={copied} icon={CopyIcon} />
          </InputGroupButton>
        </InputGroupAddon>
      </InputGroup>
      {status === 'active' ? (
        <>
          <p className="text-foreground-soft inline-flex items-center gap-2 text-sm">
            {row.shareEndsAt ? <GlobeClockIcon className="text-success shrink-0" /> : <GlobeIcon className="text-success shrink-0" />}
            {row.shareEndsAt ? t('c:share.anyone_until', { date: dateShort(row.shareEndsAt, 'day') }) : t('c:share.anyone')}
          </p>
          <Button variant="outline" className="w-fit" disabled={disabled} onClick={() => run(unshare)}>
            <GlobeOffIcon />
            {t('c:share.end')}
          </Button>
        </>
      ) : (
        <>
          <p className="text-foreground-soft inline-flex items-center gap-2 text-sm">
            <LockIcon className="text-muted-foreground shrink-0" />
            {status === 'ended' && row.shareEndsAt
              ? t('c:share.ended_on', { date: dateShort(row.shareEndsAt, 'day') })
              : t('c:share.people_with_access')}
          </p>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`share-last-day-${row.id}`}>{t('c:share.last_day')}</Label>
            <Input
              id={`share-last-day-${row.id}`}
              type="date"
              className="w-fit"
              min={inputDay(new Date())}
              value={lastDay}
              onChange={({ target }) => setLastDay(target.value)}
            />
            <FieldDescription>{t('c:share.last_day.text')}</FieldDescription>
          </div>
          <Button className="w-fit" disabled={disabled || pastDay} onClick={shareRow}>
            <GlobeIcon />
            {t('c:share.with_anyone')}
          </Button>
        </>
      )}
      {!isOnline && <p className="text-muted-foreground text-sm">{t('c:share.offline.text')}</p>}
    </div>
  );
}
