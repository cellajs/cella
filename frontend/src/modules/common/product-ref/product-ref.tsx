// review:unreviewed

import { LinkIcon } from 'lucide-react';
import { use } from 'react';
import { useTranslation } from 'react-i18next';
import type { ProductEntityType } from 'shared';
import { productLinkLetter, productRef, productRefNumber } from 'shared/numbered-products';
import { prepareAnnouncement } from '~/modules/common/announce';
import { GridTooltipContext } from '~/modules/common/data-table/grid-tooltip';
import { useMatchTerms } from '~/modules/common/match-highlight/match-terms';
import { toaster } from '~/modules/common/toaster/toaster';
import { TooltipButton } from '~/modules/common/tooltip-button';
import { useCopyToClipboard } from '~/modules/common/use-copy-to-clipboard';
import { cn } from '~/utils/cn';
import '~/modules/common/product-ref/product-ref.css';

/** How long the check stays drawn after a copy. */
const checkShownMs = 1600;

interface ProductRefProps {
  type: ProductEntityType;
  number: number;
  /** Read at the click: the row's address in the app, or null while it has none to copy. */
  link: () => string | null;
  /** What the tip says after a copy, where "Copied" says too little. */
  copiedText?: string;
  tabIndex?: number;
  /** Outside a table: a table's tooltip opens beside the cell. */
  side?: 'top' | 'bottom';
  className?: string;
}

/** An `A7` button that copies the product's link; nothing for a row not yet numbered. */
export function ProductRef({ type, number, link, copiedText, tabIndex, side = 'top', className }: ProductRefProps) {
  const { t } = useTranslation();
  // A search finds a product by its number, not by the text `A7`
  const named = useMatchTerms().some((term) => productRefNumber(type, term) === number);
  const inTable = use(GridTooltipContext);
  const { copied, copyToClipboard } = useCopyToClipboard(checkShownMs);
  const ref = productRef(type, number);
  const doneText = copiedText ?? t('c:copied');
  const tooltip = copied ? doneText : t('c:copy_link');

  if (!ref) return null;

  const handleClick = async (target: HTMLElement) => {
    const text = link();
    if (!text || !(await copyToClipboard(text, target, doneText))) toaster.error(t('c:copy_failed'));
  };

  const content = (
    <>
      <span data-ref-slot aria-hidden="true">
        <span data-ref-prefix>{productLinkLetter(type)?.toUpperCase()}</span>
        <LinkIcon data-ref-copy strokeWidth={2.5} />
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
      {number}
    </>
  );

  const button = (
    <button
      type="button"
      tabIndex={tabIndex}
      onFocus={({ currentTarget }) => prepareAnnouncement(currentTarget)}
      onClick={({ currentTarget }) => handleClick(currentTarget)}
      aria-label={`${t('c:copy_link')}: ${ref}`}
      data-product-ref
      data-copied={copied || undefined}
      {...(inTable && { 'data-tooltip': 'true', 'data-tooltip-content': tooltip })}
      className={cn(
        'focus-effect text-muted-foreground hover:text-foreground focus-visible:text-foreground cursor-pointer rounded-sm font-mono text-[0.875em] font-normal whitespace-nowrap transition-colors duration-150',
        className,
      )}
    >
      {named ? <mark data-match="">{content}</mark> : content}
    </button>
  );

  if (inTable) return button;

  return (
    <TooltipButton toolTipContent={tooltip} side={side} sideOffset={5} hideWhenDetached>
      {button}
    </TooltipButton>
  );
}
