// review:unreviewed

import { type ReactNode, use } from 'react';
import { useTranslation } from 'react-i18next';
import { prepareAnnouncement } from '~/modules/common/announce';
import { GridTooltipContext } from '~/modules/common/data-table/grid-tooltip';
import type { IconComponent } from '~/modules/common/icons/types';
import { toaster } from '~/modules/common/toaster/toaster';
import { TooltipButton } from '~/modules/common/tooltip-button';
import { useCopyToClipboard } from '~/modules/common/use-copy-to-clipboard';
import { cn } from '~/utils/cn';
import '~/modules/common/copy-ref/copy-ref.css';

/** How long the check stays drawn after a copy. */
const checkShownMs = 1600;

interface CopyRefProps {
  children: ReactNode;
  /** The ref as the button's accessible name speaks it, after `hint`. */
  label: string;
  /** The tip before a copy, such as "Copy link". */
  hint: string;
  icon: IconComponent;
  /** Read at the click: the text to copy, or null while there is none. */
  copy: () => string | null;
  /** A letter ahead of the text that the icon replaces on hover; without one, the icon follows the text. */
  prefix?: string;
  /** What the tip says after a copy, where "Copied" says too little. */
  copiedText?: string;
  /** A search matched the whole ref. */
  marked?: boolean;
  tabIndex?: number;
  /** Outside a table: a table's tooltip opens beside the cell. */
  side?: 'top' | 'bottom';
  className?: string;
}

/** A short reference in muted mono that copies on click and draws a check. */
export function CopyRef({ children, label, hint, icon: Icon, copy, prefix, copiedText, marked, tabIndex, side = 'top', className }: CopyRefProps) {
  const { t } = useTranslation();
  const inTable = use(GridTooltipContext);
  const { copied, copyToClipboard } = useCopyToClipboard(checkShownMs);
  const doneText = copiedText ?? t('c:copied');
  const tooltip = copied ? doneText : hint;

  const handleClick = async (target: HTMLElement) => {
    const text = copy();
    if (!text || !(await copyToClipboard(text, target, doneText))) toaster.error(t('c:copy_failed'));
  };

  const slot = (
    <span data-ref-slot={prefix ? 'prefix' : 'after'} aria-hidden="true">
      {prefix && <span data-ref-prefix>{prefix}</span>}
      <Icon data-ref-copy strokeWidth={2.5} />
      <svg
        data-ref-check
        aria-hidden="true"
        className="lucide"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={3.2}
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path pathLength={1} d="M4 12.5l5 5L20 6.5" />
      </svg>
    </span>
  );

  const content = prefix ? (
    <>
      {slot}
      {children}
    </>
  ) : (
    <>
      {children}
      {slot}
    </>
  );

  const button = (
    <button
      type="button"
      tabIndex={tabIndex}
      onFocus={({ currentTarget }) => prepareAnnouncement(currentTarget)}
      onClick={({ currentTarget }) => handleClick(currentTarget)}
      aria-label={`${hint}: ${label}`}
      data-copy-ref
      data-copied={copied || undefined}
      {...(inTable && { 'data-tooltip': 'true', 'data-tooltip-content': tooltip })}
      className={cn(
        'focus-effect text-muted-foreground hover:text-foreground focus-visible:text-foreground cursor-pointer rounded-sm font-mono text-[0.875em] font-normal whitespace-nowrap transition-colors duration-150',
        className,
      )}
    >
      {marked ? <mark data-match="">{content}</mark> : content}
    </button>
  );

  if (inTable) return button;

  return (
    <TooltipButton toolTipContent={tooltip} side={side} sideOffset={5} hideWhenDetached>
      {button}
    </TooltipButton>
  );
}
