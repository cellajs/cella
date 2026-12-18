// review:unreviewed

import { Accordion as AccordionPrimitive } from '@base-ui/react/accordion';
import { ChevronDownIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import type { IconComponent } from '~/modules/common/icons/types';
import { StatusDot, type StatusDotVariant } from '~/modules/common/status-dot';
import { AccordionContent } from '~/modules/ui/accordion';
import { Card } from '~/modules/ui/card';
import { HelpText } from '~/modules/ui/help-toggle';
import { cn } from '~/utils/cn';

export const variantTextClasses: Record<StatusDotVariant, string> = {
  primary: 'text-primary',
  brand: 'text-brand',
  success: 'text-success',
  info: 'text-info',
  warning: 'text-warning',
  destructive: 'text-destructive',
  muted: 'text-muted-foreground',
};

export function TileIconBadge({ icon: Icon }: { icon: IconComponent }) {
  return (
    <span className="bg-card absolute -right-1.25 -bottom-0.25 flex size-4 items-center justify-center rounded-full">
      <Icon className="size-3" />
    </span>
  );
}

interface TileHeadProps {
  /** Sized by the tile and hidden from assistive technology. */
  icon: ReactNode;
  title: ReactNode;
  badges?: ReactNode;
  /** A new `ripple` value ripples the dot. */
  status?: { variant: StatusDotVariant; label: string; ripple?: number };
  meta: ReactNode;
  wrapMeta?: boolean;
}

function TileHead({ icon, title, badges, status, meta, wrapMeta }: TileHeadProps) {
  return (
    <>
      <span className="relative shrink-0 [&>img]:size-6 [&>svg]:size-6" aria-hidden="true">
        {icon}
        {status && (
          <StatusDot variant={status.variant} pulse={false} className="ring-card absolute -right-0.5 bottom-0.5 size-2.5 ring-2">
            {status.ripple !== undefined && (
              <span
                key={status.ripple}
                className="absolute inset-0 animate-[ping_1.2s_ease-out_2_forwards] rounded-full bg-inherit opacity-45 motion-reduce:hidden"
              />
            )}
          </StatusDot>
        )}
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex min-w-0 items-center gap-2">
          <span className="min-w-0 truncate text-sm font-medium">{title}</span>
          {badges}
        </span>
        <span className={cn('text-muted-foreground text-sm', !wrapMeta && 'truncate')}>
          {status && (
            <>
              <span className={variantTextClasses[status.variant]}>{status.label}</span>
              {meta && ' · '}
            </>
          )}
          {meta}
        </span>
      </span>
    </>
  );
}

export interface ExpandableTileProps extends TileHeadProps {
  value: string;
  lead?: ReactNode;
  /** `ExpandableTileDetail`s. */
  details?: ReactNode;
  actions?: ReactNode;
  className?: string;
  panelClassName?: string;
}

/** Goes inside an `Accordion`, each tile with a `value` of its own. */
export function ExpandableTile({ value, lead, details, actions, className, panelClassName, ...head }: ExpandableTileProps) {
  return (
    <AccordionPrimitive.Item
      value={value}
      render={
        <Card
          className={cn(
            'focus-ring:has-[>button:focus-visible]:ring-2 focus-ring:has-[>button:focus-visible]:ring-ring focus-ring:has-[>button:focus-visible]:ring-offset-2 focus-ring:has-[>button:focus-visible]:ring-offset-background gap-0 py-0 sm:gap-0 sm:py-0',
            className,
          )}
        />
      }
    >
      <AccordionPrimitive.Trigger className="group/expandable-tile flex min-h-14 w-full items-center gap-3 px-3 py-2 text-left focus-visible:outline-hidden">
        <TileHead {...head} />
        <ChevronDownIcon className="text-muted-foreground size-4 shrink-0 transition-transform duration-200 group-data-panel-open/expandable-tile:rotate-180" />
      </AccordionPrimitive.Trigger>
      <AccordionContent className={cn('flex flex-col gap-3 pr-3 pb-3 pl-12', panelClassName)}>
        {lead}
        {details && <dl className="grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-3">{details}</dl>}
        {actions && <div className="flex flex-wrap items-center gap-x-3 gap-y-2">{actions}</div>}
      </AccordionContent>
    </AccordionPrimitive.Item>
  );
}

interface ExpandableTileDetailProps {
  label: string;
  wide?: boolean;
  children: ReactNode;
}

export function ExpandableTileDetail({ label, wide, children }: ExpandableTileDetailProps) {
  return (
    <div className={cn('min-w-0', wide && 'col-span-full')}>
      <dt className="group-label text-xs">{label}</dt>
      <dd className={cn('text-sm', !wide && 'truncate')}>{children}</dd>
    </div>
  );
}

interface TileListHeadingProps {
  title: string;
  /** Shown from one up. */
  count: number;
  /** Opens from a help toggle beside the title. */
  help?: ReactNode;
  className?: string;
  children?: ReactNode;
}

export function TileListHeading({ title, count, help, className, children }: TileListHeadingProps) {
  const heading = (
    <h3 className="group-label">
      {title}
      {count > 0 && <span className="text-muted-foreground ml-3 font-normal">{count}</span>}
    </h3>
  );

  if (help)
    return (
      <HelpText content={help} action={children} className={className}>
        {heading}
      </HelpText>
    );

  return (
    <div className={cn('flex items-center justify-between gap-2', children && 'min-h-9', className)}>
      {heading}
      {children}
    </div>
  );
}
