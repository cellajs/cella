// review:unreviewed

import { memo } from 'react';
import type { EntityType } from 'shared';
import { getInitials } from 'shared/utils/get-initials';
import type { IconComponent } from '~/modules/common/icons/types';
import { Avatar, AvatarFallback, AvatarImage, type AvatarProps } from '~/modules/ui/avatar';
import { cn } from '~/utils/cn';
import { placeholderColorClass } from '~/utils/placeholder-color-class';

/** The fields an avatar draws; a whole entity row passes. */
export interface AvatarEntity {
  id?: string;
  entityType?: EntityType;
  name?: string | null;
  thumbnailUrl?: string | null;
}

export interface EntityAvatarProps extends AvatarProps {
  entity?: AvatarEntity;
  className?: string;
  icon?: IconComponent;
}

export const EntityAvatar = memo(function EntityAvatar({ entity = {}, icon: Icon, className, ...props }: EntityAvatarProps) {
  const { id, entityType, name, thumbnailUrl } = entity;
  if (Icon)
    return (
      <Avatar
        {...props}
        data-type={entityType}
        className={cn('bg-background items-center justify-center rounded-md data-[type=user]:rounded-full', className)}
      >
        <Icon className="fill-accent size-[70%] opacity-70" />
      </Avatar>
    );

  const avatarBackground = placeholderColorClass(id);
  const [initial, secondInitial] = getInitials(name);
  const isUser = entityType === 'user';

  return (
    <Avatar {...props} data-type={entityType} className={cn('rounded-md data-[type=user]:rounded-full', className)}>
      {thumbnailUrl && <AvatarImage src={thumbnailUrl} alt={name ?? ''} draggable={false} className="transition-[filter]" />}
      {/* The `@container` lets the letters scale with the avatar */}
      <AvatarFallback className={cn('@container transition-colors', avatarBackground)}>
        <span className="sr-only">{name}</span>
        {/* Inter's line box sits letters about 1px high; trimming to cap height and baseline centers them */}
        <span
          aria-hidden
          className={cn(
            'more-contrast:text-black/85 text-[50cqi] leading-none font-semibold text-black/50 transition-colors [text-box:trim-both_cap_alphabetic]',
            isUser && '@max-[1.5rem]:font-bold @min-[calc(1.5rem+1px)]:text-[40cqi]',
          )}
        >
          {initial ?? '-'}
          {isUser && secondInitial}
        </span>
      </AvatarFallback>
    </Avatar>
  );
});
