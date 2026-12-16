// review:reviewed by:flipvanhaaren (2026-12-16, a5e0962a)

import { Separator as SeparatorPrimitive } from '@base-ui/react/separator';
import { cn } from '~/utils/cn';

export function Separator({ className, orientation = 'horizontal', ...props }: SeparatorPrimitive.Props) {
  return (
    <SeparatorPrimitive
      data-slot="separator"
      orientation={orientation}
      className={cn('bg-border shrink-0 data-horizontal:h-px data-horizontal:w-full data-vertical:h-full data-vertical:w-px', className)}
      {...props}
    />
  );
}
