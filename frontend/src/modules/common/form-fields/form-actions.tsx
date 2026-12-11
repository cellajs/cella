// review status:unreviewed

import type { ComponentProps } from 'react';
import { cn } from '~/utils/cn';

/** Takes the submit button first, then the form's way out. */
export function FormActions({ className, ...props }: ComponentProps<'div'>) {
  return <div data-form-actions className={cn('flex flex-wrap gap-2 max-sm:*:first:flex-1', className)} {...props} />;
}
