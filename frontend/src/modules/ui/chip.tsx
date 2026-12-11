// review status:unreviewed

import { XIcon } from 'lucide-react';
import type { ComponentProps, MouseEvent, ReactNode } from 'react';
import { Button } from '~/modules/ui/button';
import { cn } from '~/utils/cn';

/** `lg` for a chip pressed by touch in a row of its own. */
export type ChipSize = 'default' | 'lg';

export type Removable =
  | { onRemove?: never; removeLabel?: never }
  | {
      onRemove: () => void;
      /** Accessible name of the remove button. */
      removeLabel: string;
    };

type ChipProps = Omit<ComponentProps<'span'>, 'children'> & {
  children: ReactNode;
  /** Media as tall as the chip, drawn over the chip's start edge. */
  start?: ReactNode;
  /** Keeps its width while the text truncates. */
  end?: ReactNode;
  /** Makes the value a button beside the remove button; a mouse press on either leaves focus where it is. */
  onPress?: () => void;
  /** Accessible name of the value's button, when its text alone does not say what a press does. */
  pressLabel?: string;
  isExpanded?: boolean;
  size?: ChipSize;
} & Removable;

const keepFocus = (event: MouseEvent) => event.preventDefault();

/** Buttons cannot nest: a picker's trigger sits behind a `pointer-events-none` row that chip buttons opt out of. */
export function Chip({ className, children, start, end, onRemove, removeLabel, onPress, pressLabel, isExpanded, size, ...props }: ChipProps) {
  const value = <span className="truncate">{children}</span>;
  const media = start && <span className="-my-px mr-1.5 -ml-px flex shrink-0">{start}</span>;

  return (
    <span
      data-slot="chip"
      className={cn(
        'bg-border flex max-w-full min-w-0 items-center rounded-full border text-sm',
        size === 'lg' ? 'h-7' : 'h-6',
        start || onPress ? 'pl-0' : 'pl-2.5',
        onRemove ? 'pr-0.5' : 'pr-2.5',
        className,
      )}
      {...props}
    >
      {!onPress && media}
      {onPress ? (
        <button
          type="button"
          data-slot="chip-value"
          aria-label={pressLabel}
          aria-expanded={isExpanded}
          onMouseDown={keepFocus}
          onClick={onPress}
          className={cn(
            'focus-effect focus-inset hover:bg-hover pointer-events-auto flex h-full min-w-0 cursor-pointer items-center rounded-[inherit] transition-colors',
            start ? 'pl-0' : 'pl-2.5',
            size === 'lg' ? 'pr-1.5' : 'pr-2.5',
          )}
        >
          {/* Inside the button: a press on the media acts on the value too */}
          {media}
          {value}
        </button>
      ) : (
        value
      )}
      {end && <span className="ml-1.5 shrink-0">{end}</span>}
      {onRemove && (
        <Button
          type="button"
          variant="ghost"
          size="icon"
          press={false}
          aria-label={removeLabel}
          onMouseDown={onPress && keepFocus}
          onClick={onRemove}
          className={cn(
            'focus-inset pointer-events-auto shrink-0 rounded-full',
            size === 'lg' ? ['size-6', onPress && '-ml-1'] : ['size-5', !onPress && 'ml-0.5'],
          )}
        >
          <XIcon />
        </Button>
      )}
    </span>
  );
}
