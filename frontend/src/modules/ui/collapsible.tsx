// review status:unreviewed

import { Collapsible as CollapsiblePrimitive } from '@base-ui/react/collapsible';
import { cn } from '~/utils/cn';

export function Collapsible({ ...props }: CollapsiblePrimitive.Root.Props) {
  return <CollapsiblePrimitive.Root data-slot="collapsible" {...props} />;
}

export function CollapsibleTrigger({ render, nativeButton = !render, ...props }: CollapsiblePrimitive.Trigger.Props) {
  return <CollapsiblePrimitive.Trigger data-slot="collapsible-trigger" nativeButton={nativeButton} render={render} {...props} />;
}

/** Animates from `md` up only: below `md` the height transition drops frames while the panel mounts its content. */
export function CollapsibleContent({ animated = true, className, ...props }: CollapsiblePrimitive.Panel.Props & { animated?: boolean }) {
  return (
    <CollapsiblePrimitive.Panel
      data-slot="collapsible-content"
      className={cn(
        animated &&
          'overflow-hidden md:h-(--collapsible-panel-height) md:transition-[height] md:duration-200 md:ease-out md:data-ending-style:h-0 md:data-starting-style:h-0 md:motion-reduce:transition-none',
        className,
      )}
      {...props}
    />
  );
}
