// review:unreviewed

import { cva, type VariantProps } from 'class-variance-authority';
import { type ComponentProps, createContext, use } from 'react';
import { CloseButton } from '~/modules/ui/close-button';
import { cn } from '~/utils/cn';

const alertVariants = cva(
  'group/alert relative grid w-full grid-cols-[0_1fr] items-start gap-y-0.5 rounded-lg border px-4 py-3 text-sm has-[>svg]:grid-cols-[calc(var(--spacing)*4)_1fr] has-[>svg]:gap-x-3 sm:has-[>[data-slot=alert-action]]:grid-cols-[auto_1fr_auto] sm:has-[>[data-slot=alert-action]]:not-has-[>[data-slot=alert-title]]:items-baseline [&>svg]:size-4 [&>svg]:translate-y-0.5 [&>svg]:text-current',
  {
    variants: {
      variant: {
        default: 'bg-card text-card-foreground',
        destructive: 'intent-destructive soft-bg soft-border soft-text',
        success: 'intent-success soft-bg soft-border soft-text',
        // Info tints only its surface and icon: its copy reads as body text.
        info: 'intent-info soft-bg soft-border text-foreground *:data-[slot=alert-description]:text-foreground-soft [&>svg]:text-info',
        plain: 'border-primary/20 bg-background/80 text-primary',
        warning: 'intent-warning soft-bg soft-border soft-text',
      },
    },
    defaultVariants: { variant: 'default' },
  },
);

const AlertCloseContext = createContext<(() => void) | undefined>(undefined);

/** From `sm` up, `AlertAction` holds the close button; otherwise the button sits top right. */
export function Alert({
  className,
  variant,
  onClose,
  children,
  ...props
}: ComponentProps<'div'> & VariantProps<typeof alertVariants> & { onClose?: () => void }) {
  return (
    <AlertCloseContext value={onClose}>
      <div
        data-slot="alert"
        role="alert"
        className={cn(alertVariants({ variant }), onClose && 'pr-12 sm:has-[>[data-slot=alert-action]]:pr-4', className)}
        {...props}
      >
        {onClose && (
          <CloseButton
            size="icon-micro"
            onClick={onClose}
            className="absolute top-2.5 right-2.5 sm:group-has-[>[data-slot=alert-action]]/alert:hidden"
          />
        )}
        {children}
      </div>
    </AlertCloseContext>
  );
}

export function AlertTitle({ className, ...props }: ComponentProps<'div'>) {
  return <div data-slot="alert-title" className={cn('col-start-2 line-clamp-1 min-h-4 font-medium tracking-tight', className)} {...props} />;
}

export function AlertDescription({ className, ...props }: ComponentProps<'div'>) {
  return (
    <div
      data-slot="alert-description"
      className={cn('col-start-2 w-full min-w-0 justify-items-start gap-1 text-sm wrap-break-word', className)}
      {...props}
    />
  );
}

export function AlertAction({ className, children, ...props }: ComponentProps<'div'>) {
  const onClose = use(AlertCloseContext);

  return (
    <div
      data-slot="alert-action"
      // A grid gives the close button's `aspect-square` its width, from the row height
      className={cn(
        'col-start-2 mt-2 sm:col-start-3 sm:row-span-2 sm:row-start-1 sm:mt-0 sm:ml-3 sm:grid sm:grid-flow-col sm:gap-2 sm:group-has-[>[data-slot=alert-title]]/alert:self-center',
        className,
      )}
      {...props}
    >
      {children}
      {onClose && <CloseButton size="icon-micro" onClick={onClose} className="aspect-square h-full w-auto max-sm:hidden" />}
    </div>
  );
}
