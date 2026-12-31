// review:unreviewed

import { TooltipButton } from '~/modules/common/tooltip-button';
import { formatCount, formatExactCount, shortCountFrom } from '~/utils/format-count';

interface ShortCountProps {
  value: number;
  className?: string;
}

/** Exact below 10,000. From there compact (12K), with the exact number in a tooltip and for screen readers. */
export function ShortCount({ value, className }: ShortCountProps) {
  const exact = formatExactCount(value);
  if (value < shortCountFrom) return <span className={className}>{exact}</span>;

  return (
    <TooltipButton toolTipContent={exact}>
      <span className={className}>
        <span aria-hidden>{formatCount(value)}</span>
        <span className="sr-only">{exact}</span>
      </span>
    </TooltipButton>
  );
}
