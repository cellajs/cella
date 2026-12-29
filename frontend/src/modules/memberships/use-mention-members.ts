// review:unreviewed

import { useInfiniteQuery } from '@tanstack/react-query';
import { type AncestorIdColumns, hierarchy, type ProductEntityType } from 'shared';
import { useCan } from '~/modules/entities/use-can';
import { membersListQueryOptions } from '~/modules/memberships/query';
import type { Member } from '~/modules/memberships/types';
import { listRows } from '~/query/lists/list-data';

/** Mention candidates come from the row's home channel, its deepest ancestor; none when the user may not read its people. */
export function useMentionMembers<T extends ProductEntityType>(entityType: T, row: { organizationId: string } & AncestorIdColumns<T>) {
  const { organizationId } = row;
  const [deepest] = hierarchy.resolveNonNullAncestors<ProductEntityType>(entityType, row);
  const homeId = deepest?.id ?? organizationId;
  const homeType = deepest?.type ?? 'organization';

  const can = useCan();
  // The home channel's ancestor ids are the row's own
  const readsPeople = can('read', 'user', { ...row, id: homeId, entityType: homeType });

  const membersQuery = useInfiniteQuery({
    ...membersListQueryOptions({ channelId: homeId, channelType: homeType, organizationId }),
    enabled: readsPeople,
  });
  return listRows<Member>(membersQuery.data);
}
