// review:unreviewed

import { LinkIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { ProductEntityType } from 'shared';
import { productLinkLetter, productRef, productRefNumber } from 'shared/numbered-products';
import { CopyRef } from '~/modules/common/copy-ref/copy-ref';
import { useMatchTerms } from '~/modules/common/match-highlight/match-terms';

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
export function ProductRef({ type, number, link, copiedText, tabIndex, side, className }: ProductRefProps) {
  const { t } = useTranslation();
  // A search finds a product by its number, not by the text `A7`
  const named = useMatchTerms().some((term) => productRefNumber(type, term) === number);
  const ref = productRef(type, number);

  if (!ref) return null;

  return (
    <CopyRef
      label={ref}
      hint={t('c:copy_resource', { resource: t('c:link') })}
      icon={LinkIcon}
      copy={link}
      prefix={productLinkLetter(type)?.toUpperCase()}
      marked={named}
      {...{ copiedText, tabIndex, side, className }}
    >
      {number}
    </CopyRef>
  );
}
