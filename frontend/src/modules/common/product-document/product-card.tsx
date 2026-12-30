// review:unreviewed

import type { ComponentProps, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { DateTooltip } from '~/modules/common/date-tooltip';
import { Card } from '~/modules/ui/card';
import { cn } from '~/utils/cn';

interface ProductCardProps extends ComponentProps<typeof Card> {
  /** Rings the card as the focus ring would: the editor inside holds the focus. */
  editing: boolean;
}

/** The card around a `ProductDocument`. Its sections own their padding, so a divider spans the card. */
export function ProductCard({ editing, className, ...props }: ProductCardProps) {
  return (
    <Card
      // The offset color serves the editing ring, or a ring of the caller, at rest
      className={cn(
        'focus-effect ring-offset-background gap-0 py-0 sm:gap-0 sm:py-0',
        editing && 'bg-background ring-ring ring-2 ring-offset-2',
        className,
      )}
      {...props}
    />
  );
}

interface ProductCardMetaProps {
  /** Badges ahead of the muted row. */
  badges?: ReactNode;
  /** The muted row: marks, dates and the options button. */
  children: ReactNode;
}

/** Floats a card's badges, dates and options beside the title of its document, inside a `flow-root`. The card leaves it out while editing. */
export function ProductCardMeta({ badges, children }: ProductCardMetaProps) {
  return (
    // `relative z-10`: the document's positioned content, a later sibling, would paint over the cluster and take its presses
    <div className="relative z-10 float-right ml-2 flex flex-wrap items-center justify-end gap-x-2 gap-y-1">
      {badges}
      <div className="text-muted-foreground flex items-center gap-2 text-sm">{children}</div>
    </div>
  );
}

interface ProductEditedMarkProps {
  updatedAt: string | null;
  /** The stamp an edit counts from: the create, or a publish. */
  since: string;
}

/** "Edited" beside a product's date, with the time of the edit on hover. */
export function ProductEditedMark({ updatedAt, since }: ProductEditedMarkProps) {
  const { t } = useTranslation();
  // Only a gap of more than 5 seconds counts as an edit: `updatedAt` trails the create and publish stamps by write-path bookkeeping.
  if (!updatedAt || Date.parse(updatedAt) - Date.parse(since) <= 5000) return null;

  return (
    <DateTooltip date={updatedAt} className="text-xs">
      {t('c:edited')}
    </DateTooltip>
  );
}
