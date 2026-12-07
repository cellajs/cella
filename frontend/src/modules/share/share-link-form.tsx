import { CopyIcon, Link2Icon, Link2OffIcon } from 'lucide-react';
import { type MouseEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useCopyToClipboard } from '~/hooks/use-copy-to-clipboard';
import { useOnlineManager } from '~/hooks/use-online-manager';
import { announce } from '~/modules/common/announce';
import { CopiedIcon } from '~/modules/common/copied-icon';
import { type ShareMarkFields, shareStatus } from '~/modules/share/share-status';
import { Button } from '~/modules/ui/button';
import { FieldDescription, FieldLabel } from '~/modules/ui/field';
import { Input } from '~/modules/ui/input';
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from '~/modules/ui/input-group';
import { dateShort } from '~/utils/date-short';

interface ShareLinkFormProps {
  row: ShareMarkFields & { id: string };
  /** `~share`, resolving to the link; `shareEndsAt` left out keeps the end of a share that runs. */
  share: (shareEndsAt?: string | null) => Promise<{ link: string }>;
  /** `~unshare`. */
  unshare: () => Promise<unknown>;
}

/** The local calendar day of `date` as a date input reads it. */
const inputDay = (date: Date) => new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);

/**
 * A member's control of a row's share link: create it with an optional last day, then copy it or end the share. The
 * link lives in this component's state alone; copying it again asks `~share`, which answers the same link.
 */
export function ShareLinkForm({ row, share, unshare }: ShareLinkFormProps) {
  const { t } = useTranslation();
  const isOnline = useOnlineManager();
  const { copied, copyToClipboard } = useCopyToClipboard();
  const [link, setLink] = useState<string | null>(null);
  const [lastDay, setLastDay] = useState('');
  const [pending, setPending] = useState(false);

  const status = shareStatus(row);
  // A share ended here or elsewhere takes its link along.
  const shownLink = status === 'active' ? link : null;
  const disabled = pending || !isOnline;

  // The global handler reports a failed request.
  const run = async (action: () => Promise<void>) => {
    setPending(true);
    await action().catch(() => {});
    setPending(false);
  };

  const copy = async (target: HTMLElement, value: string) => {
    if (await copyToClipboard(value)) announce(target, t('c:copied'));
  };

  // The share ends as the chosen day ends, on this device's clock.
  const createLink = () => run(async () => setLink((await share(lastDay ? new Date(`${lastDay}T23:59:59.999`).toISOString() : null)).link));

  const copyLink = ({ currentTarget }: MouseEvent<HTMLButtonElement>) =>
    run(async () => {
      const answered = shownLink ?? (await share()).link;
      setLink(answered);
      await copy(currentTarget, answered);
    });

  const endShare = () =>
    run(async () => {
      await unshare();
      setLink(null);
    });

  return (
    <div className="flex flex-col gap-4">
      {status === 'active' ? (
        <>
          <p className="text-foreground-soft inline-flex items-center gap-2 text-sm">
            <Link2Icon className="text-faint-foreground shrink-0" />
            {row.shareEndsAt ? t('c:share.until', { date: dateShort(row.shareEndsAt, 'day') }) : t('c:share.without_end')}
          </p>
          {shownLink && (
            <InputGroup>
              <InputGroupInput readOnly value={shownLink} aria-label={t('c:share.link')} onFocus={({ target }) => target.select()} />
              <InputGroupAddon align="inline-end">
                <InputGroupButton size="icon-xs" aria-label={t('c:copy_link')} onClick={({ currentTarget }) => copy(currentTarget, shownLink)}>
                  <CopiedIcon copied={copied} icon={CopyIcon} />
                </InputGroupButton>
              </InputGroupAddon>
            </InputGroup>
          )}
          <div className="flex flex-wrap gap-2">
            <Button disabled={disabled} onClick={copyLink}>
              <CopyIcon />
              {t('c:copy_link')}
            </Button>
            <Button variant="outline" disabled={disabled} onClick={endShare}>
              <Link2OffIcon />
              {t('c:share.end')}
            </Button>
          </div>
        </>
      ) : (
        <>
          {status === 'ended' && row.shareEndsAt && (
            <p className="text-muted-foreground text-sm">{t('c:share.ended_on', { date: dateShort(row.shareEndsAt, 'day') })}</p>
          )}
          <div className="flex flex-col gap-1.5">
            <FieldLabel htmlFor={`share-last-day-${row.id}`}>{t('c:share.last_day')}</FieldLabel>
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
          <Button className="w-fit" disabled={disabled} onClick={createLink}>
            <Link2Icon />
            {t('c:share.create_link')}
          </Button>
        </>
      )}
      {!isOnline && <p className="text-muted-foreground text-sm">{t('c:share.offline.text')}</p>}
    </div>
  );
}
