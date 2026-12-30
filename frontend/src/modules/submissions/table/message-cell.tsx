// review:unreviewed

import { ChevronRightIcon, CopyIcon, ReplyIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { CopiedIcon } from '~/modules/common/copied-icon';
import { useCopyToClipboard } from '~/modules/common/use-copy-to-clipboard';
import { Button } from '~/modules/ui/button';
import { cn } from '~/utils/cn';

const maxSubjectLength = 80;

interface MessageCellProps {
  email: string;
  message: string;
  open: boolean;
  onToggle: () => void;
  tabIndex: number;
  /** A line above the message, which then folds into one line: the row keeps its height. */
  lead?: ReactNode;
}

/** A message folded to the row's height; a click anywhere in the cell opens it in place. */
export function MessageCell({ email, message, open, onToggle, tabIndex, lead }: MessageCellProps) {
  const { t } = useTranslation();

  return (
    <div className={cn('flex w-full min-w-0 gap-2 leading-5', !open && 'items-center')}>
      <span className={cn('flex shrink-0 items-center', open && 'h-(--dg-row-height)')}>
        {/* No press effect: its transform would shrink the hit area from the cell to the button */}
        <Button
          variant="quiet"
          size="icon-micro"
          press={false}
          tabIndex={tabIndex}
          aria-label={t('c:message')}
          aria-expanded={open}
          className={cn(!open && 'after:absolute after:inset-0')}
          onClick={onToggle}
        >
          <ChevronRightIcon className={cn('size-4 transition-transform', open && 'rotate-90')} />
        </Button>
      </span>
      {open ? (
        <div className={cn('min-w-0 grow pb-4', lead ? 'pt-[calc((var(--dg-row-height)-2.5rem)/2)]' : 'pt-[calc((var(--dg-row-height)-1.25rem)/2)]')}>
          {lead}
          <p className={cn('max-w-measure wrap-anywhere whitespace-pre-line', lead && 'mt-2')}>{message.trim()}</p>
          <MessageActions {...{ email, message, tabIndex }} />
        </div>
      ) : (
        <div className="flex min-w-0 grow flex-col">
          {lead}
          {lead ? (
            <span className="text-muted-foreground truncate">{message.replace(/\s+/g, ' ').trim()}</span>
          ) : (
            <MessagePreview message={message} />
          )}
        </div>
      )}
    </div>
  );
}

interface MessageActionsProps {
  email: string;
  message: string;
  tabIndex: number;
}

function MessageActions({ email, message, tabIndex }: MessageActionsProps) {
  const { t } = useTranslation();
  const { copied, copyToClipboard } = useCopyToClipboard();
  const subject = `Re: ${foldMessage(message).firstLine.slice(0, maxSubjectLength)}`;

  return (
    <div className="mt-4 flex flex-wrap gap-2">
      <Button variant="outline" size="xs" tabIndex={tabIndex} render={<a href={`mailto:${email}?subject=${encodeURIComponent(subject)}`} />}>
        <ReplyIcon className="size-4" />
        {t('c:reply_by_email')}
      </Button>
      <Button variant="outline" size="xs" tabIndex={tabIndex} onClick={(event) => void copyToClipboard(message, event.currentTarget)}>
        <CopiedIcon copied={copied} icon={CopyIcon} />
        {t('c:copy_resource', { resource: t('c:text') })}
      </Button>
    </div>
  );
}

/** The first line, and the lines below it folded into one. */
function foldMessage(message: string) {
  const [firstLine, ...lines] = message.trim().split('\n');
  return { firstLine, rest: lines.join(' ').replace(/\s+/g, ' ').trim() };
}

function MessagePreview({ message }: { message: string }) {
  const { firstLine, rest } = foldMessage(message);
  if (!rest) return <span className="line-clamp-2">{firstLine}</span>;
  return (
    <>
      <span className="truncate">{firstLine}</span>
      <span className="text-muted-foreground truncate">{rest}</span>
    </>
  );
}
