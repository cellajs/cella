// review:reviewed by:flipvanhaaren (2026-12-16, a230c76a)

import { Switch as SwitchPrimitive } from '@base-ui/react/switch';
import { cn } from '~/utils/cn';

interface SwitchProps extends SwitchPrimitive.Root.Props {
  size?: 'sm' | 'default';
}

export function Switch({ className, size = 'default', ...props }: SwitchProps) {
  return (
    <SwitchPrimitive.Root
      data-slot="switch"
      data-size={size}
      className={cn(
        'peer group/switch focus-effect data-checked:bg-primary data-unchecked:bg-input relative inline-flex shrink-0 items-center rounded-full border border-transparent transition-all data-disabled:cursor-not-allowed data-disabled:opacity-50 data-[size=default]:h-[1.15rem] data-[size=default]:w-8 data-[size=default]:after:absolute data-[size=default]:after:-inset-x-2 data-[size=default]:after:-inset-y-2 data-[size=sm]:h-4 data-[size=sm]:w-7 data-[size=sm]:after:absolute data-[size=sm]:after:-inset-x-3 data-[size=sm]:after:-inset-y-2',
        className,
      )}
      {...props}
    >
      <SwitchPrimitive.Thumb
        data-slot="switch-thumb"
        className="bg-background dark:data-checked:bg-primary-foreground dark:data-unchecked:bg-foreground pointer-events-none block rounded-full ring-0 transition-transform group-data-[size=default]/switch:size-4 group-data-[size=sm]/switch:size-3.5 data-checked:translate-x-[calc(100%-2px)] data-unchecked:translate-x-0"
      />
    </SwitchPrimitive.Root>
  );
}
