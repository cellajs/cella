// review:unreviewed

import { Popover as PopoverPrimitive } from '@base-ui/react/popover';
import { Link } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useEventListener } from '~/hooks/use-event-listener';
import { HighlightText } from '~/modules/common/match-highlight/highlight-text';
import { Popover, PopoverContent, PopoverTrigger } from '~/modules/ui/popover';
import { cn } from '~/utils/cn';

/** One thing an operation's access depends on: a proof, a guard, a limit, a scope or its MCP tool. */
export interface AccessValue {
  value: string;
  name: string;
  /** What it means for a caller; without it the value stays plain text. */
  description?: string;
  /** The name to look it up by in the code or the spec. */
  code?: string;
  /** Adds the link to the docs page on guards. */
  isGuard?: boolean;
}

export const explainedUnderline = 'underline decoration-foreground/40 decoration-dotted underline-offset-3 hover:decoration-foreground';

const triggerClass = 'focus-effect cursor-pointer rounded-xs pointer-coarse:py-1.5';

/** The close delay lets the pointer cross the gap to the card. */
const openBehavior = { openOnHover: true, closeDelay: 150 };

const cardProps = {
  side: 'bottom',
  align: 'start',
  collisionPadding: 16,
  className: 'flex w-75 max-w-[calc(100vw-2rem)] flex-col gap-3 p-3 md:w-100',
} as const;

function Explanations({ items }: { items: AccessValue[] }) {
  const { t } = useTranslation();

  return (
    <>
      {items.map(({ value, name, description, code }) => (
        <div key={value} className="flex flex-col gap-1">
          <p className="text-sm font-medium">{name}</p>
          {description && <p className="text-muted-foreground text-sm text-pretty">{description}</p>}
          {code && <code className="text-muted-foreground font-mono text-xs">{code}</code>}
        </div>
      ))}
      {items.some(({ isGuard }) => isGuard) && (
        <Link
          to="/docs/page/$"
          params={{ _splat: 'security/permissions/enforcement' }}
          hash="guards"
          className="focus-effect w-fit rounded-xs text-sm underline underline-offset-3"
        >
          {t('c:docs.permissions_link')}
        </Link>
      )}
    </>
  );
}

interface ExplainedValueProps {
  item: AccessValue;
  /** False shows the value alone, while the row's help shows every explanation. */
  enabled: boolean;
  className?: string;
  children: ReactNode;
}

/** A value in an Access row that opens its explanation. */
export function ExplainedValue({ item, enabled, className, children }: ExplainedValueProps) {
  if (!enabled || !item.description) return children;

  return (
    <Popover>
      <PopoverTrigger {...openBehavior} className={cn(triggerClass, className)}>
        {children}
      </PopoverTrigger>
      <PopoverContent {...cardProps} aria-label={item.name}>
        <Explanations items={[item]} />
      </PopoverContent>
    </Popover>
  );
}

const cellHandle = PopoverPrimitive.createHandle<{ label: string; items: AccessValue[] }>();

/** Past this length a cell shows its first value and a count: the card lists them all. */
const maxCellText = 28;

interface AccessCellProps {
  /** Labels the card. */
  label: string;
  items: AccessValue[];
  tabIndex: number;
  className?: string;
}

/** The popup lives in `AccessCellPopover`, shared by every cell: a hover never renders the grid. */
export function AccessCell({ label, items, tabIndex, className }: AccessCellProps) {
  const text = items.map(({ name }) => name).join(', ');
  if (!items.some(({ description }) => description)) {
    return (
      <div className={cn('text-muted-foreground truncate text-xs', className)}>
        <HighlightText text={text} />
      </div>
    );
  }

  const isLong = items.length > 1 && text.length > maxCellText;

  return (
    <PopoverTrigger
      handle={cellHandle}
      payload={{ label, items }}
      tabIndex={tabIndex}
      {...openBehavior}
      className={cn(
        triggerClass,
        'text-muted-foreground hover:text-foreground data-popup-open:text-foreground flex max-w-full items-center gap-1.5 text-left text-xs',
        className,
      )}
    >
      <span className={cn('truncate', explainedUnderline)}>
        <HighlightText text={isLong ? items[0].name : text} />
      </span>
      {isLong && <span className="bg-muted text-muted-foreground shrink-0 rounded-full px-1.5">+{items.length - 1}</span>}
    </PopoverTrigger>
  );
}

/** The popup every `AccessCell` of a table opens. */
export function AccessCellPopover() {
  // A row scrolled out of the virtualized grid takes the trigger along: the card would drop to the window's corner
  useEventListener('scroll', () => cellHandle.close(), { capture: true, passive: true });

  return (
    <Popover handle={cellHandle}>
      {({ payload }) =>
        payload && (
          <PopoverContent {...cardProps} aria-label={payload.label}>
            <Explanations items={payload.items} />
          </PopoverContent>
        )
      }
    </Popover>
  );
}
