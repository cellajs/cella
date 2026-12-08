import { LinkIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { ProductEntityType } from 'shared';
import { productLinkLetter, productRef, productRefNumber } from 'shared/numbered-products';
import { useCopyToClipboard } from '~/hooks/use-copy-to-clipboard';
import { announce, prepareAnnouncement } from '~/modules/common/announce';
import { useMatchScope } from '~/modules/common/match-highlight/match-scope';
import { toaster } from '~/modules/common/toaster/toaster';
import { TooltipButton } from '~/modules/common/tooltip-button';
import { cn } from '~/utils/cn';
import '~/modules/common/product-ref/product-ref.css';

/** How long the check stays drawn after a copy, in ms. */
const checkDuration = 1600;

interface ProductRefProps {
  type: ProductEntityType;
  number: number;
  /** Read at the click: a link names its home channel's code only once that channel's row is cached (`productShareLink`). */
  link: () => string | null;
  tabIndex?: number;
  /** Where the tooltip opens: below at a sheet's top edge. */
  side?: 'top' | 'bottom';
  className?: string;
}

/** @public `A7` in code type, a step under the text around it: copies the product's share link and draws a check over its letter once it has (product-ref.css); nothing for a row not yet numbered. */
export function ProductRef({ type, number, link, tabIndex, side = 'top', className }: ProductRefProps) {
  const { t } = useTranslation();
  // A search finds a product by its number, not by the text `A7`
  const named = useMatchScope().some((term) => productRefNumber(type, term) === number);
  const { copied, copyToClipboard } = useCopyToClipboard(checkDuration);
  const ref = productRef(type, number);

  if (!ref) return null;

  const handleClick = async (target: HTMLElement) => {
    const text = link();
    if (!text || !(await copyToClipboard(text))) return toaster.error(t('c:copy_failed'));
    announce(target, t('c:copied'));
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

  return (
    <TooltipButton toolTipContent={copied ? t('c:copied') : t('c:copy_link')} side={side} sideOffset={5} hideWhenDetached>
      <button
        type="button"
        tabIndex={tabIndex}
        onFocus={({ currentTarget }) => prepareAnnouncement(currentTarget)}
        onClick={({ currentTarget }) => handleClick(currentTarget)}
        aria-label={`${t('c:copy_link')}: ${ref}`}
        data-product-ref
        data-copied={copied || undefined}
        className={cn(
          'focus-effect text-muted-foreground hover:text-foreground focus-visible:text-foreground cursor-pointer rounded-sm font-mono text-[0.875em] font-normal whitespace-nowrap transition-colors duration-150',
          className,
        )}
      >
        {named ? <mark data-match="">{content}</mark> : content}
      </button>
    </TooltipButton>
  );
}
