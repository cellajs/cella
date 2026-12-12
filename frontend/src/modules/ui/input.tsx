// review status:unreviewed

import type * as React from 'react';
import { cn } from '~/utils/cn';
import { tw } from '~/utils/tw';

export const inputClass = tw(
  'focus-effect border-input bg-background text-md selection:bg-primary selection:text-primary-foreground placeholder:text-muted-foreground aria-invalid:border-destructive w-full rounded-md border px-3 py-2 outline-hidden transition-[color,box-shadow] disabled:cursor-not-allowed disabled:opacity-50 sm:text-sm',
);

/** Keeps password managers from adding an icon or markup to a search field or a field for someone else's address. */
export const skipPasswordManagers = { 'data-1p-ignore': true, 'data-lpignore': 'true', 'data-np-skip': true } as const;

export function Input({ className, type, ...props }: React.ComponentProps<'input'>) {
  return <input type={type} data-slot="input" className={cn(inputClass, 'h-10 min-w-0 disabled:pointer-events-none', className)} {...props} />;
}
