import { useRender } from '@base-ui/react/use-render';
import { cva, type VariantProps } from 'class-variance-authority';
import { LoaderCircleIcon } from 'lucide-react';
import type * as React from 'react';
import { cn } from '~/utils/cn';
import { tw } from '~/utils/tw';

/** The glass variant's surface, for fields and groups beside glass buttons. */
export const glassClass = tw('border-glass-edge bg-glass backdrop-blur-md');

export const buttonVariants = cva(
  'focus-effect inline-flex items-center justify-center gap-2 rounded-md border border-transparent bg-clip-padding text-sm font-medium whitespace-nowrap transition-colors disabled:pointer-events-none disabled:opacity-50 aria-busy:pointer-events-none aria-busy:opacity-50',
  {
    variants: {
      // default, secondary, outline, ghost and the solid hover follow shadcn's base-vega; the neutral hovers take the one
      // hover tint, which an opaque fill takes premixed. Outline keeps the input edge, rests flat and keeps its opaque page
      // fill in dark mode, so an edgeless scope, an open state and media behind it leave it intact; link stays underlined.
      // The intents, `soft`, quiet (a ghost in the muted color of a group label until hovered or focused), outline-ghost
      // and glass (over media), cell, input, row and nav are additions.
      variant: {
        default: 'intent-primary',
        brand: 'intent-brand',
        destructive: 'intent-destructive',
        success: 'intent-success',
        info: 'intent-info',
        warning: 'intent-warning',
        secondary: 'bg-secondary text-secondary-foreground hover:bg-muted-hover aria-expanded:bg-secondary aria-expanded:text-secondary-foreground',
        outline: 'border-input bg-background hover:bg-background-hover hover:text-foreground aria-expanded:bg-muted aria-expanded:text-foreground',
        ghost: 'hover:bg-hover hover:text-foreground aria-expanded:bg-muted aria-expanded:text-foreground',
        quiet:
          'text-muted-foreground hover:bg-hover hover:text-foreground focus-visible:text-foreground aria-expanded:bg-muted aria-expanded:text-foreground',
        link: 'link-inline text-primary',
        'outline-ghost': 'border-foreground/20 bg-background/20 hover:border-foreground/30 hover:bg-background/40 hover:text-foreground',
        glass: [glassClass, 'hover:border-glass-edge-hover hover:bg-background/60 aria-busy:opacity-100'],
        cell: 'group/cell-button text-foreground-soft hover:text-foreground flex w-full justify-start font-normal focus-visible:ring-transparent focus-visible:ring-offset-transparent *:data-[slot=avatar]:transition-opacity hover:*:data-[slot=avatar]:opacity-100 sm:*:data-[slot=avatar]:opacity-80',
        input: 'border-input bg-background aria-invalid:border-destructive',
        // A list row in a DrawerRowGroup, as in the menu sheet
        row: 'text-md active:bg-accent relative w-full justify-start gap-3 font-normal',
        // A row of a navigation list or aside, under its group's label; each list marks its active row its own way
        nav: 'focus-inset text-muted-foreground hover:bg-hover hover:text-foreground justify-start font-normal',
      },
      soft: { true: '', false: '' },
      // Feedback while held (the press utility); input-styled buttons stay put like the fields they sit among, rows show a fill
      press: { true: 'active:press', false: '' },
      size: {
        default: 'h-10 px-3 py-2',
        micro: 'h-6 gap-1 p-1 text-xs',
        xs: 'h-8 gap-1.5 px-2',
        sm: 'h-9 gap-1.5 px-3',
        lg: 'h-11 px-4',
        block: 'h-12 w-full rounded-xl px-4',
        xl: 'h-14 rounded-lg px-6 text-lg',
        // An icon size is the height of the size it is named after
        'icon-micro': 'size-6',
        'icon-xs': 'size-8',
        'icon-sm': 'size-9',
        icon: 'size-10',
        cell: 'h-full p-0',
        auto: 'h-auto',
      },
    },
    // Solid intent fills are gated on `soft: false`: `.soft-text` sorts before `.text-*` in the compiled
    // sheet, so a variant that also emitted `text-<intent>-foreground` would wash out its soft form.
    compoundVariants: [
      // Only intent variants have a soft form; surface-colored ones (`secondary`) would paint `soft-text` near-invisible.
      {
        variant: ['default', 'brand', 'destructive', 'success', 'info', 'warning'],
        soft: true,
        // The strong steps keep the button legible on a soft-tinted surface.
        className: 'soft-bg-strong soft-border-medium hover:soft-bg-stronger hover:soft-border-strong soft-text-strong hover:soft-text-stronger',
      },
      { variant: 'default', soft: false, className: 'bg-primary text-primary-foreground hover:bg-primary/80' },
      { variant: 'brand', soft: false, className: 'bg-brand text-brand-foreground hover:bg-brand/80' },
      { variant: 'destructive', soft: false, className: 'bg-destructive text-destructive-foreground hover:bg-destructive/80' },
      { variant: 'success', soft: false, className: 'bg-success text-success-foreground hover:bg-success/80' },
      { variant: 'info', soft: false, className: 'bg-info text-info-foreground hover:bg-info/80' },
      { variant: 'warning', soft: false, className: 'bg-warning text-warning-foreground hover:bg-warning/80' },
      // A row's height and inset outrank the size variant, sized like a native action sheet row
      { variant: 'row', className: 'h-11 px-4' },
      // A disabled solid fill is a flat tint, so it can't read as a live secondary button; a busy one keeps its fill under the spinner.
      {
        variant: ['default', 'brand', 'destructive', 'success', 'info', 'warning'],
        soft: false,
        className: 'disabled:not-aria-busy:bg-foreground/10 disabled:not-aria-busy:text-foreground/40 disabled:not-aria-busy:opacity-100',
      },
    ],
    defaultVariants: { variant: 'default', soft: false, size: 'default', press: true },
  },
);

export interface ButtonProps extends React.ComponentProps<'button'>, VariantProps<typeof buttonVariants> {
  loading?: boolean;
  render?: useRender.RenderProp;
}

const preventActivation = (event: React.MouseEvent) => event.preventDefault();

/**
 * `loading` overlays a spinner and refuses activation, keeping the button's width, name and focus as Base UI's
 * `focusableWhenDisabled` does; native buttons default to `type="button"`.
 */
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
      // A `render` element such as a Link keeps its own semantics, so only the native button gets a type; a link styled as a button never drags.
      ...(render ? { draggable: false } : { type: 'button' }),
      'data-slot': 'button',
      className: cn(buttonVariants({ variant, soft, size, press: press ?? (variant !== 'input' && variant !== 'row'), className })),
      disabled,
      'aria-disabled': loading || undefined,
      'aria-busy': loading || undefined,
      ...props,
      // Cancelling the click also cancels a submit, implicit submission from a field included.
      onClick: loading ? preventActivation : onClick,
      children: content,
    },
  });
}
