// review:reviewed by:flipvanhaaren (2026-12-16, a734775f)

import { Avatar as AvatarPrimitive } from '@base-ui/react/avatar';
import { Children, type ComponentProps } from 'react';
import { cn } from '~/utils/cn';

export interface AvatarProps extends AvatarPrimitive.Root.Props {
  size?: 'default' | 'sm' | 'lg';
}

export function Avatar({ className, size = 'default', ...props }: AvatarProps) {
  return (
    <AvatarPrimitive.Root
      data-slot="avatar"
      data-size={size}
      className={cn('group/avatar relative flex size-8 shrink-0 overflow-hidden select-none data-[size=lg]:size-10 data-[size=sm]:size-6', className)}
      {...props}
    />
  );
}

export function AvatarImage({ className, ...props }: AvatarPrimitive.Image.Props) {
  return <AvatarPrimitive.Image data-slot="avatar-image" className={cn('aspect-square size-full object-cover', className)} {...props} />;
}

export function AvatarFallback({ className, ...props }: AvatarPrimitive.Fallback.Props) {
  return (
    <AvatarPrimitive.Fallback
      data-slot="avatar-fallback"
      className={cn('bg-muted text-muted-foreground flex size-full items-center justify-center group-data-[size=sm]/avatar:text-xs', className)}
      {...props}
    />
  );
}

export interface AvatarGroupProps extends ComponentProps<'span'> {
  /** Most items shown, the overflow pill included. */
  limit?: number;
  overflowClassName?: string;
}

export function AvatarGroup({ children, className, limit, overflowClassName, ...props }: AvatarGroupProps) {
  const items = Children.toArray(children);
  const hidden = limit && items.length > limit ? items.length - limit + 1 : 0;

  return (
    <span data-slot="avatar-group" className={cn('relative flex items-center justify-end *:not-first:-ms-2', className)} {...props}>
      {hidden ? items.slice(0, -hidden) : items}
      {hidden > 0 && (
        <span
          data-slot="avatar-group-count"
          className={cn('bg-background relative flex size-10 shrink-0 items-center justify-center rounded-full shadow-xs', overflowClassName)}
        >
          +{hidden}
        </span>
      )}
    </span>
  );
}
