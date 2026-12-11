// review status:unreviewed

import type * as React from 'react';
import { cn } from '~/utils/cn';

/** Draws no focus ring or shadow: the grid cell draws focus. */
export function EditCellInput({ className, type, ...props }: React.ComponentProps<'input'>) {
  return (
    <input
      type={type}
      data-slot="edit-cell-input"
      className={cn(
        'placeholder:text-faint-foreground size-full min-w-0 bg-transparent px-3 text-sm outline-hidden',
        'selection:bg-primary selection:text-primary-foreground',
        'disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50',
        className,
      )}
      {...props}
    />
  );
}
