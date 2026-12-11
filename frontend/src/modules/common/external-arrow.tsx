// review status:unreviewed

import { ArrowUpRightIcon } from 'lucide-react';
import { cn } from '~/utils/cn';

interface ExternalArrowProps {
  className?: string;
}

/** Brightens on hover only inside a `group/external-link` ancestor. */
export function ExternalArrow({ className }: ExternalArrowProps) {
  return <ArrowUpRightIcon className={cn('text-primary -mt-2 ml-1 inline-block opacity-50 group-hover/external-link:opacity-100', className)} />;
}
