// review:unreviewed

import { useRender } from '@base-ui/react/use-render';
import { ChevronDownIcon } from 'lucide-react';
import type { ComponentProps, KeyboardEvent, ReactElement } from 'react';
import { buttonVariants } from '~/modules/ui/button';
import { cn } from '~/utils/cn';

// The hover fill follows the whole row, chevron included
const linkLook = cn(buttonVariants({ variant: null }), 'group-hover/expand-row:bg-hover group-hover/expand-row:text-foreground');

interface ExpandRowProps extends ComponentProps<'div'> {
  isExpanded: boolean;
  onToggle: () => void;
  /** False leaves out the chevron, `aria-expanded` and the arrow keys */
  expandable?: boolean;
  /** The row's link or button; `children` is its content and the other props go to the row's wrapper */
  render: ReactElement<{ className?: string }>;
}

/** A row whose link or button expands what follows it: the arrow keys and a chevron at its end toggle it too. */
export function ExpandRow({ isExpanded, onToggle, expandable = true, render, className, children, ...divProps }: ExpandRowProps) {
  const handleKeyDown = (event: KeyboardEvent) => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (event.key !== (isExpanded ? 'ArrowLeft' : 'ArrowRight')) return;
    event.preventDefault();
    onToggle();
  };

  const row = useRender({
    render,
    props: {
      // The row's own classes win here: Base UI joins class strings, which keeps both sides of a conflict
      className: cn(linkLook, expandable && 'pr-9', render.props.className),
      ...(expandable && { 'aria-expanded': isExpanded, onKeyDown: handleKeyDown }),
      children,
    },
  });

  return (
    <div className={cn('group/expand-row relative', className)} {...divProps}>
      {row}
      {expandable && (
        <button
          type="button"
          tabIndex={-1}
          aria-hidden="true"
          className="group/expand-toggle no-focus-ring:h-full absolute inset-y-0 right-1 my-auto flex size-8 items-center justify-center"
          // Chrome focuses a clicked button; focus stays where it was
          onMouseDown={(event) => event.preventDefault()}
          onClick={onToggle}
        >
          <span className="group-hover/expand-toggle:bg-hover group-active/expand-toggle:bg-hover flex size-6 items-center justify-center rounded-sm">
            <ChevronDownIcon className={cn('opacity-40 transition duration-200 group-hover/expand-toggle:opacity-100', isExpanded && 'rotate-180')} />
          </span>
        </button>
      )}
    </div>
  );
}
