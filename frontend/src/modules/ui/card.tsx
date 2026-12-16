// review:reviewed by:flipvanhaaren (2026-12-16, 733a4ba8)

import type { ComponentProps } from 'react';
import { cn } from '~/utils/cn';

export function Card({ className, ...props }: ComponentProps<'div'>) {
  return (
    <div
      data-slot="card"
      className={cn('bg-card text-card-foreground flex flex-col gap-3 rounded-lg border py-3 sm:gap-6 sm:py-6', className)}
      {...props}
    />
  );
}

export function CardHeader({ className, ...props }: ComponentProps<'div'>) {
  return (
    <div
      data-slot="card-header"
      className={cn(
        '@container/card-header grid auto-rows-min grid-rows-[auto_auto] items-start gap-2 px-3 has-data-[slot=card-action]:grid-cols-[1fr_auto] sm:px-6',
        className,
      )}
      {...props}
    />
  );
}

/** Pass `level` when the title heads a page section: a heading lets assistive technology jump to it. */
export function CardTitle({ className, level, ...props }: ComponentProps<'div'> & { level?: 1 | 2 | 3 | 4 }) {
  const Tag = level ? (`h${level}` as const) : 'div';
  return <Tag data-slot="card-title" className={cn('flex min-h-3 items-center leading-none font-semibold sm:min-h-6', className)} {...props} />;
}

export function CardDescription({ className, ...props }: ComponentProps<'div'>) {
  return <div data-slot="card-description" className={cn('text-muted-foreground min-w-0 text-sm wrap-break-word', className)} {...props} />;
}

export function CardContent({ className, ...props }: ComponentProps<'div'>) {
  return <div data-slot="card-content" className={cn('px-3 sm:px-6', className)} {...props} />;
}

export function CardFooter({ className, ...props }: ComponentProps<'div'>) {
  return <div data-slot="card-footer" className={cn('flex items-center px-3 sm:px-6', className)} {...props} />;
}
