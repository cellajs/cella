// review:reviewed by:flipvanhaaren (2026-12-16, 3d54b91e)

import type { ComponentProps } from 'react';
import { cn } from '~/utils/cn';

/** For a search field, or an address that is not the user's own. */
export const skipPasswordManagers = { 'data-1p-ignore': true, 'data-lpignore': 'true', 'data-np-skip': true } as const;

export function Input({ className, type, ...props }: ComponentProps<'input'>) {
  return (
    <input
      type={type}
      data-slot="input"
      className={cn(
        'focus-effect border-input bg-background text-md selection:bg-primary selection:text-primary-foreground placeholder:text-muted-foreground aria-invalid:border-destructive h-10 w-full min-w-0 rounded-md border px-3 py-2 transition-[color,box-shadow] disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50 sm:text-sm',
        className,
      )}
      {...props}
    />
  );
}
