// review:unreviewed

import type { ReactNode } from 'react';
import { cn } from '~/utils/cn';

export interface DetailRow {
  label: string;
  value?: ReactNode;
}

interface DetailRowsProps {
  rows: DetailRow[];
  /** Labels are keys, such as attribute names: monospace, cut off when long. */
  keyed?: boolean;
  className?: string;
}

/** Labels beside their values, stacked on a phone; a row without a value is left out. */
export function DetailRows({ rows, keyed, className }: DetailRowsProps) {
  return (
    <dl
      className={cn('grid grid-cols-[minmax(7rem,auto)_minmax(0,1fr)] items-baseline gap-x-4 gap-y-1.5 max-sm:grid-cols-1 max-sm:gap-y-0', className)}
    >
      {rows
        .filter(({ value }) => value)
        .map(({ label, value }) => (
          <div key={label} className="contents">
            <dt className={cn('text-muted-foreground', keyed && 'truncate font-mono')}>{label}</dt>
            <dd className="min-w-0 wrap-anywhere max-sm:mb-1.5">{value}</dd>
          </div>
        ))}
    </dl>
  );
}
