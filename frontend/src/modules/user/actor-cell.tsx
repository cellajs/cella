// review:unreviewed

import { BotIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { ActorRef } from 'sdk';
import type { TableColumn } from '~/modules/common/data-table/types';
import { EntityAvatar } from '~/modules/common/entity-avatar';
import { MatchTerms } from '~/modules/common/match-highlight/match-terms';
import { Badge } from '~/modules/ui/badge';
import { UserCell } from '~/modules/user/user-cell';
import { cn } from '~/utils/cn';

interface ActorColumnOptions {
  name: string;
  hidden?: boolean;
}

/** Who created or last changed the row. */
export const actorColumn = <T extends { createdBy?: ActorRef | null; updatedBy?: ActorRef | null }>(
  key: 'createdBy' | 'updatedBy',
  { name, hidden }: ActorColumnOptions,
): TableColumn<T> => ({
  key,
  name,
  hidden,
  minWidth: 160,
  placeholderValue: '-',
  renderCell: ({ row, tabIndex }) => {
    const actor = row[key];
    return actor && <ActorCell actor={actor} tabIndex={tabIndex} />;
  },
});

interface ActorCellProps {
  actor: ActorRef;
  tabIndex: number;
  className?: string;
}

/** In a compact table a user writer shows the avatar alone, the name in a tooltip; a service account shows whole. */
export function ActorCell({ actor, tabIndex, className }: ActorCellProps) {
  const { t } = useTranslation();

  if (actor.kind === 'user') {
    // No list searches its writers, so a writer's name never takes the list's marks
    return (
      <MatchTerms terms={[]}>
        <UserCell user={{ ...actor, entityType: 'user' }} tabIndex={tabIndex} compactable className={className} />
      </MatchTerms>
    );
  }

  return (
    <span className={cn('flex items-center gap-2', className)}>
      <EntityAvatar className="size-8" entity={actor} icon={BotIcon} />
      <span className="truncate">{actor.name}</span>
      <Badge variant="outline" className="shrink-0">
        {t('c:service_account')}
      </Badge>
    </span>
  );
}
