// review status:unreviewed

import { useRelativeDate } from '~/hooks/use-relative-date';

/** Stays current while `date` is recent. `compact` drops "ago" and shortens the unit, e.g. "2d". */
export function RelativeDate({ date, compact }: { date: string; compact?: boolean }) {
  return useRelativeDate(date, compact ? { compact } : { ago: true });
}
