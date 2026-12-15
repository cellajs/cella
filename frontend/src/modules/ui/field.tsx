// review:unreviewed

import type { ComponentProps } from 'react';
import { Label } from '~/modules/ui/label';
import { cn } from '~/utils/cn';

export function FieldSet({ className, ...props }: ComponentProps<'fieldset'>) {
  return (
    <fieldset
      data-slot="field-set"
      className={cn('flex flex-col gap-6', 'has-[>[data-slot=checkbox-group]]:gap-3 has-[>[data-slot=radio-group]]:gap-3', className)}
      {...props}
    />
  );
}

export function FieldLegend({ className, ...props }: ComponentProps<'legend'>) {
  return <legend data-slot="field-legend" className={cn('mb-3 text-sm font-medium', className)} {...props} />;
}

export function FieldLayout({ className, ...props }: ComponentProps<'div'>) {
  return (
    <div
      role="group"
      data-slot="field"
      className={cn(
        'group/field data-[invalid=true]:text-destructive flex w-full flex-row items-center gap-3',
        '[&>[data-slot=field-label]]:flex-auto',
        'has-[>[data-slot=field-content]]:items-start has-[>[data-slot=field-content]]:*:[[role=checkbox],[role=radio]]:mt-px',
        className,
      )}
      {...props}
    />
  );
}

export function FieldContent({ className, ...props }: ComponentProps<'div'>) {
  return <div data-slot="field-content" className={cn('group/field-content flex flex-1 flex-col gap-1.5 leading-snug', className)} {...props} />;
}

export function FieldLabel({
  className,
  card,
  ...props
}: ComponentProps<typeof Label> & {
  /** Turns the label into a choice tile around a nested `FieldLayout`. */
  card?: boolean;
}) {
  return (
    <Label
      data-slot="field-label"
      className={cn(
        'group/field-label peer/field-label flex w-fit gap-2 leading-snug group-data-[disabled=true]/field:opacity-50',
        card && [
          'border-input hover:border-input-hover w-full cursor-pointer flex-col rounded-md border *:data-[slot=field]:p-4',
          // The padding is room for a description: an option without a description is no taller than a button
          '[&:not(:has([data-slot=field-description]))>[data-slot=field]]:py-2',
          'has-data-checked:border-primary has-data-checked:bg-primary/5 dark:has-data-checked:bg-primary/10',
          'has-data-disabled:hover:border-input has-data-disabled:cursor-not-allowed',
        ],
        className,
      )}
      {...props}
    />
  );
}

export function FieldTitle({ className, ...props }: ComponentProps<'div'>) {
  return (
    <div
      data-slot="field-title"
      className={cn('flex w-fit items-center gap-2 text-sm leading-snug font-medium group-data-[disabled=true]/field:opacity-50', className)}
      {...props}
    />
  );
}

export function FieldDescription({ className, ...props }: ComponentProps<'p'>) {
  return <p data-slot="field-description" className={cn('text-muted-foreground text-sm font-normal', className)} {...props} />;
}

export function FieldError({ className, ...props }: ComponentProps<'div'>) {
  return <div role="alert" data-slot="field-error" className={cn('text-destructive text-sm font-normal', className)} {...props} />;
}
