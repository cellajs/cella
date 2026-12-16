// review:unreviewed

import { useRelativeDate } from '~/hooks/use-relative-date';

/** `compact` reads "2d", the default "2 days ago". */
export function RelativeDate({ date, compact }: { date: string; compact?: boolean }) {
  return useRelativeDate(date, compact ? { compact } : { ago: true });
}
