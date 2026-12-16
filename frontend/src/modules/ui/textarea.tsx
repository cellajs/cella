// review:reviewed by:flipvanhaaren (2026-12-16, 208d908c)

import type { ComponentProps } from 'react';
import { cn } from '~/utils/cn';

export function Textarea({ className, ...props }: ComponentProps<'textarea'>) {
  return (
    <textarea
      data-slot="textarea"
      className={cn(
        'focus-effect border-input bg-background text-md selection:bg-primary selection:text-primary-foreground placeholder:text-muted-foreground aria-invalid:border-destructive flex field-sizing-content min-h-16 w-full rounded-md border px-3 py-2 transition-[color,box-shadow] disabled:cursor-not-allowed disabled:opacity-50 sm:text-sm',
        className,
      )}
      {...props}
    />
  );
}
