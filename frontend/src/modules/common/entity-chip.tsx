// review status:unreviewed

import type { EntityType } from 'shared';
import { type AvatarEntity, EntityAvatar } from '~/modules/common/entity-avatar';
import type { IconComponent } from '~/modules/common/icons/types';
import { Chip } from '~/modules/ui/chip';
import { cn } from '~/utils/cn';

interface EntityChipProps {
  entity: AvatarEntity & { entityType: EntityType; name: string };
  /** Shown in place of the image or initials. */
  icon?: IconComponent;
  className?: string;
}

export function EntityChip({ entity, icon, className }: EntityChipProps) {
  const isUser = entity.entityType === 'user';

  return (
    <Chip
      start={<EntityAvatar aria-hidden entity={entity} icon={icon} className={cn('size-6', !isUser && 'rounded-r-none')} />}
      className={cn(!isUser && 'rounded-md', className)}
    >
      {entity.name}
    </Chip>
  );
}
