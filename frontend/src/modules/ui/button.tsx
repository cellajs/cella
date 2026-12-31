// review:reviewed by:flipvanhaaren (2026-12-16, fa709721)

import { useRender } from '@base-ui/react/use-render';
import { cva, type VariantProps } from 'class-variance-authority';
import { LoaderCircleIcon } from 'lucide-react';
import type { ComponentProps, MouseEvent } from 'react';
import { cn } from '~/utils/cn';

export const buttonVariants = cva(
  'focus-effect inline-flex items-center justify-center gap-2 rounded-md border border-transparent bg-clip-padding text-sm font-medium whitespace-nowrap transition-colors disabled:pointer-events-none disabled:opacity-50 aria-busy:cursor-default aria-busy:opacity-50',
  {
    variants: {
      variant: {
        default: 'intent-primary',
        brand: 'intent-brand',
        destructive: 'intent-destructive',
        success: 'intent-success',
        info: 'intent-info',
        warning: 'intent-warning',
        secondary: 'bg-secondary text-secondary-foreground hover:bg-secondary/80 aria-expanded:bg-secondary aria-expanded:text-secondary-foreground',
        outline: 'border-input bg-background hover:bg-hover-layer hover:text-foreground aria-expanded:bg-muted aria-expanded:text-foreground',
        ghost: 'hover:bg-hover hover:text-foreground aria-expanded:bg-hover aria-expanded:text-foreground',
        quiet:
          'text-muted-foreground hover:bg-hover hover:text-foreground focus-visible:text-foreground aria-expanded:bg-hover aria-expanded:text-foreground',
        link: 'link-inline text-primary',
        glass: 'glass hover:border-foreground/30 more-contrast:hover:border-foreground hover:bg-background/60 aria-busy:opacity-100',
        cell: 'group/cell-button cell-ring text-foreground-soft hover:text-foreground flex w-full justify-start font-normal *:data-[slot=avatar]:transition-[opacity,scale] hover:*:data-[slot=avatar]:opacity-100 sm:*:data-[slot=avatar]:opacity-80',
        input: 'border-input bg-background aria-invalid:border-destructive',
        row: 'text-md active:bg-accent relative w-full justify-start gap-3 font-normal',
        nav: 'focus-inset text-muted-foreground hover:bg-hover hover:text-foreground justify-start font-normal',
      },
      soft: { true: '', false: '' },
      press: { true: 'active:press', false: '' },
      size: {
        default: 'h-10 px-3 py-2',
        micro: 'h-6 gap-1 p-1 text-xs',
        xs: 'h-8 gap-1.5 px-2',
        sm: 'h-9 gap-1.5 px-3',
        lg: 'h-11 px-4',
        block: 'h-12 w-full rounded-xl px-4',
        xl: 'h-14 rounded-lg px-6 text-lg',
        'icon-micro': 'size-6',
        'icon-xs': 'size-8',
        'icon-sm': 'size-9',
        icon: 'size-10',
        // Over the cell's own padding: a click up to the cell's edge counts
        cell: '-mx-2 h-full w-[calc(100%+1rem)] shrink-0 px-2 py-0',
        // The label takes its own width and a click anywhere in the cell. A second control in the cell is `relative` to stand above it.
        'cell-cover': 'h-auto w-auto min-w-0 p-0 after:absolute after:inset-0',
        auto: 'h-auto',
      },
    },
    compoundVariants: [
      {
        variant: ['default', 'brand', 'destructive', 'success', 'info', 'warning'],
        soft: true,
        // An opaque tint keeps the text at 4.5:1 under the pointer and on a tinted alert
        className: 'soft-bg soft-text hover:bg-hover-layer border-(--intent-color)/40 hover:border-(--intent-color)',
      },
      { variant: 'default', soft: false, className: 'bg-primary text-primary-foreground hover:bg-primary/80' },
      { variant: 'brand', soft: false, className: 'bg-brand text-brand-foreground hover:bg-brand/80' },
      { variant: 'destructive', soft: false, className: 'bg-destructive text-intent-foreground hover:bg-destructive/80' },
      { variant: 'success', soft: false, className: 'bg-success text-intent-foreground hover:bg-success/80' },
      { variant: 'info', soft: false, className: 'bg-info text-intent-foreground hover:bg-info/80' },
      { variant: 'warning', soft: false, className: 'bg-warning text-intent-foreground hover:bg-warning/80' },
      { variant: 'row', className: 'h-11 px-4' },
      {
        variant: ['default', 'brand', 'destructive', 'success', 'info', 'warning'],
        soft: false,
        className: 'disabled:not-aria-busy:bg-foreground/10 disabled:not-aria-busy:text-foreground/40 disabled:not-aria-busy:opacity-100',
      },
    ],
    defaultVariants: { variant: 'default', soft: false, size: 'default', press: true },
  },
);

export interface ButtonProps extends ComponentProps<'button'>, VariantProps<typeof buttonVariants> {
  loading?: boolean;
  render?: useRender.RenderProp;
}

const preventActivation = (event: MouseEvent) => event.preventDefault();

/** The press effect's transform would shrink the area of a `cell-cover` to its label. */
const pressless = (variant: ButtonProps['variant'], size: ButtonProps['size']) => variant === 'input' || variant === 'row' || size === 'cell-cover';

/** A `loading` button rejects activation and keeps its width, accessible name and focus. */
export function Button({ className, variant, soft, size, press, render, loading, disabled, onClick, children, ...props }: ButtonProps) {
  const content = loading ? (
    <span className="relative inline-flex items-center justify-center gap-[inherit]">
      <span className="inline-flex items-center gap-[inherit] opacity-0">{children}</span>
      <LoaderCircleIcon className="absolute inset-0 m-auto animate-spin" />
    </span>
  ) : (
    children
  );

  return useRender({
    defaultTagName: 'button',
    render,
    props: {
      ...(render ? { draggable: false } : { type: 'button' }),
      'data-slot': 'button',
      className: cn(buttonVariants({ variant, soft, size, press: press ?? !pressless(variant, size), className })),
      disabled,
      'aria-disabled': loading || undefined,
      'aria-busy': loading || undefined,
      ...props,
      onClick: loading ? preventActivation : onClick,
      children: content,
    },
  });
}
