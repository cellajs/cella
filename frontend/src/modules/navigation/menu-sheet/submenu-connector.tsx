// review status:unreviewed

import { cn } from '~/utils/cn';

/** Dots joining a sub-row's avatar to the row above, rendered after both rows' hover fills to paint over them. */
export function SubmenuConnector({ className }: { className?: string }) {
  return (
    <span
      aria-hidden
      className={cn(
        'text-faint-foreground pointer-events-none absolute -top-2 left-6.75 flex h-4 w-0.5 flex-col justify-evenly group-data-[icon=true]/parent:group-first/row:-top-4 group-data-[icon=true]/parent:group-first/row:h-6',
        className,
      )}
    >
      <span className="size-0.5 rounded-full bg-current" />
      <span className="size-0.5 rounded-full bg-current" />
      <span className="hidden size-0.5 rounded-full bg-current group-data-[icon=true]/parent:group-first/row:block" />
    </span>
  );
}
