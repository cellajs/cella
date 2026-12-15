// review:unreviewed

import { Menu as MenuPrimitive } from '@base-ui/react/menu';
import { Radio } from '@base-ui/react/radio';
import { RadioGroup as RadioGroupPrimitive } from '@base-ui/react/radio-group';
import { useRender } from '@base-ui/react/use-render';
import { cva, type VariantProps } from 'class-variance-authority';
import { type ComponentProps, useLayoutEffect, useRef } from 'react';
import { cn } from '~/utils/cn';

const trackVariants = cva(
  'border-input bg-muted relative isolate inline-flex w-fit max-w-full items-stretch gap-0.5 rounded-md border p-0.5 dark:bg-black/40',
  {
    variants: {
      size: {
        default: 'h-10 text-sm [--segment-px:--spacing(2.5)]',
        sm: 'h-9 text-sm [--segment-px:--spacing(2)]',
        xs: 'h-7 text-xs [--segment-px:--spacing(1.5)]',
      },
    },
    defaultVariants: { size: 'default' },
  },
);

/** One weight in both states: a heavier active label would resize its segment and shift the others. */
const segmentClassName =
  'focus-effect active:press relative inline-flex min-w-0 cursor-pointer select-none items-center justify-center gap-1.5 whitespace-nowrap rounded-sm px-(--segment-px) font-medium text-muted-foreground transition-colors hover:text-foreground not-data-checked:not-aria-[current=page]:hover:bg-hover data-disabled:pointer-events-none data-disabled:opacity-50 data-checked:text-foreground aria-[current=page]:text-foreground';

/** Finds the active segment in the DOM: a caller's selection state never has to reach the pill. */
function SegmentedPill() {
  const ref = useRef<HTMLSpanElement>(null);

  useLayoutEffect(() => {
    const pill = ref.current;
    const track = pill?.parentElement;
    if (!pill || !track) return;

    const place = () => {
      const active = track.querySelector<HTMLElement>('[data-checked], [aria-current="page"]');
      pill.hidden = !active;
      if (!active) return;
      pill.style.width = `${active.offsetWidth}px`;
      pill.style.transform = `translateX(${active.offsetLeft}px)`;
    };

    place();
    // Flushes the first placement, so only later moves glide
    pill.getBoundingClientRect();
    pill.dataset.placed = '';

    const resizes = new ResizeObserver(place);
    resizes.observe(track);
    const changes = new MutationObserver(place);
    changes.observe(track, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-checked', 'aria-current'] });

    return () => {
      resizes.disconnect();
      changes.disconnect();
    };
  }, []);

  return (
    <span
      ref={ref}
      aria-hidden
      className="inset-ring-input bg-background dark:inset-ring-input-hover dark:bg-input pointer-events-none absolute inset-y-0.5 left-0 -z-1 rounded-sm inset-ring data-placed:transition-[width,transform] data-placed:duration-200 motion-reduce:transition-none"
    />
  );
}

/** One exclusive choice that cannot be cleared; arrow keys move the selection. */
export function SegmentedControl<Value>({
  className,
  size,
  children,
  ...props
}: RadioGroupPrimitive.Props<Value> & VariantProps<typeof trackVariants>) {
  return (
    <RadioGroupPrimitive data-slot="segmented-control" className={cn(trackVariants({ size }), className)} {...props}>
      {children}
      <SegmentedPill />
    </RadioGroupPrimitive>
  );
}

export function SegmentedControlItem({ className, ...props }: Radio.Root.Props) {
  return <Radio.Root data-slot="segmented-control-item" className={cn(segmentClassName, className)} {...props} />;
}

/** In a dropdown menu, arrow keys move between the menu's rows and only Enter changes the choice. */
export function SegmentedMenuGroup({ className, size, children, ...props }: MenuPrimitive.RadioGroup.Props & VariantProps<typeof trackVariants>) {
  return (
    <MenuPrimitive.RadioGroup data-slot="segmented-menu-group" className={cn(trackVariants({ size }), className)} {...props}>
      {children}
      <SegmentedPill />
    </MenuPrimitive.RadioGroup>
  );
}

export function SegmentedMenuItem({ className, ...props }: MenuPrimitive.RadioItem.Props) {
  return (
    <MenuPrimitive.RadioItem
      data-slot="segmented-menu-item"
      className={cn(segmentClassName, 'focus:bg-hover outline-hidden', className)}
      {...props}
    />
  );
}

/** For routes: each child is a `SegmentedNavItem` that renders a `<Link>`, the active child with `aria-current="page"`. */
export function SegmentedNav({ className, size, children, ...props }: ComponentProps<'nav'> & VariantProps<typeof trackVariants>) {
  return (
    <nav data-slot="segmented-nav" className={cn(trackVariants({ size }), className)} {...props}>
      {children}
      <SegmentedPill />
    </nav>
  );
}

export function SegmentedNavItem({ className, render, ...props }: useRender.ComponentProps<'a'>) {
  return useRender({
    defaultTagName: 'a',
    render,
    props: { 'data-slot': 'segmented-nav-item', draggable: false, className: cn(segmentClassName, className), ...props },
  });
}
