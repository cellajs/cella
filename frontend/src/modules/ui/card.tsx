import type * as React from 'react';
import { cn } from '~/utils/cn';

export function Card({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="card"
      className={cn('bg-card text-card-foreground flex flex-col gap-3 rounded-lg border py-3 sm:gap-6 sm:py-6', className)}
      {...props}
    />
  );
}

/** `divided` draws an edge under the header. */
export function CardHeader({ className, divided, ...props }: React.ComponentProps<'div'> & { divided?: boolean }) {
  return (
    <div
      data-slot="card-header"
      data-divided={divided || undefined}
      className={cn(
        '@container/card-header grid auto-rows-min grid-rows-[auto_auto] items-start gap-2 px-3 has-data-[slot=card-action]:grid-cols-[1fr_auto] data-divided:border-b data-divided:pb-3 sm:px-6 sm:data-divided:pb-6',
        className,
      )}
      {...props}
    />
  );
}

/** `level` makes the title a heading (h1 to h4) where it heads a section of the page, so assistive technology can jump to it. */
export function CardTitle({ className, level, ...props }: React.ComponentProps<'div'> & { level?: 1 | 2 | 3 | 4 }) {
  const Tag = (level ? `h${level}` : 'div') as 'div';
  return <Tag data-slot="card-title" className={cn('flex min-h-3 items-center leading-none font-semibold sm:min-h-6', className)} {...props} />;
}

export function CardDescription({ className, ...props }: React.ComponentProps<'div'>) {
  return <div data-slot="card-description" className={cn('text-muted-foreground min-w-0 text-sm wrap-break-word', className)} {...props} />;
}

export function CardContent({ className, ...props }: React.ComponentProps<'div'>) {
  return <div data-slot="card-content" className={cn('px-3 sm:px-6', className)} {...props} />;
}

/** `divided` draws an edge over the footer. */
export function CardFooter({ className, divided, ...props }: React.ComponentProps<'div'> & { divided?: boolean }) {
  return (
    <div
      data-slot="card-footer"
      data-divided={divided || undefined}
      className={cn('flex items-center px-3 data-divided:border-t data-divided:pt-3 sm:px-6 sm:data-divided:pt-6', className)}
      {...props}
    />
  );
}
