// review:unreviewed

import { UsersIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from '~/hooks/use-search-params';
import { ContentPlaceholder } from '~/modules/common/content-placeholder';
import type { CellEdit } from '~/modules/common/data-grid/types';
import { DataTable, rowKeyById } from '~/modules/common/data-table/data-table';
import { orderBySort } from '~/modules/common/data-table/order-by-sort';
import { tableBarFilters } from '~/modules/common/data-table/table-bar-shell';
import { useRowSelection } from '~/modules/common/data-table/use-row-selection';
import { SearchScope } from '~/modules/common/match-highlight/match-terms';
import { useUrlSheetValue } from '~/modules/common/sheeter/use-url-sheet';
import { channelOrganizationId } from '~/modules/entities/channel-organization-id';
import type { EnrichedChannel } from '~/modules/entities/types';
import { useCan } from '~/modules/entities/use-can';
import { MembersTableBar } from '~/modules/memberships/members-table/members-bar';
import { useColumns } from '~/modules/memberships/members-table/members-columns';
import { membersListQueryOptions } from '~/modules/memberships/query';
import { useMemberUpdateMutation } from '~/modules/memberships/query-mutations';
import { membersSearchDefaults, membersSearchSchema } from '~/modules/memberships/search-params-schemas';
import type { Member } from '~/modules/memberships/types';
import { useInfiniteRows } from '~/query/lists/use-infinite-rows';

export interface MembersTableProps {
  channel: EnrichedChannel;
  /**
   * False when the table shares its page, as in a sheet: its search stays out of the URL, and it shows no export, focus
   * view, floating action or join date.
   */
  ownsPage?: boolean;
}

export function MembersTable({ channel, ownsPage = true }: MembersTableProps) {
  const { t } = useTranslation();
  const { search, setSearch } = useSearchParams({ schema: membersSearchSchema, saveDataInSearch: ownsPage, defaults: membersSearchDefaults });

  const { mutate: updateMembership } = useMemberUpdateMutation();

  const { id: channelId, entityType: channelType, tenantId } = channel;
  const organizationId = channelOrganizationId(channel);

  const can = useCan();
  const canUpdate = can('update', channel.entityType, channel);
  // The server allows a member's removal in an archived channel and in the channels below it.
  const canRemove = useCan({ ignoreArchive: true })('delete', channel.entityType, channel);

  const { q, role, orderBy } = search;

  const columnState = useColumns({ canUpdate, canRemove, ownsPage, entityType: channelType });
  const { sortColumns, setSortColumns: onSortColumnsChange } = orderBySort(orderBy, setSearch);

  // `counts` and `mfa` feed the insight and MFA columns
  const queryOptions = membersListQueryOptions({ channelId, channelType, tenantId, organizationId, ...search, include: 'counts,mfa' });

  const list = useInfiniteRows(queryOptions);
  const filters = tableBarFilters({ searchVars: search, setSearch, reset: { q: '', role: undefined } });
  const selection = useRowSelection(list.rows);
  const openUserId = useUrlSheetValue('userSheetId');

  const onCellEdit = ({ membership }: Member, { columnKey }: CellEdit) => {
    if (columnKey !== 'role') return;
    updateMembership({ path: { membershipId: membership.id, tenantId, organizationId }, body: { role: membership.role }, channelId, channelType });
  };

  return (
    <>
      <MembersTableBar
        {...{ channel, selection, filters, setSearch, columnState, ownsPage, canUpdate }}
        searchVars={{ q, role, orderBy }}
        queryKey={queryOptions.queryKey}
      />
      <SearchScope q={q}>
        <DataTable<Member>
          {...{
            ...list,
            onCellEdit,
            rowKeyGetter: rowKeyById,
            columns: columnState.columns,
            isFiltered: filters.isFiltered,
            onResetFilters: filters.onResetFilters,
            selection,
            currentRowKey: openUserId,
            sortColumns,
            onSortColumnsChange,
            emptyContent: <ContentPlaceholder icon={UsersIcon} title="c:no_resource_yet" titleOptions={{ resource: t('c:member_other') }} />,
          }}
        />
      </SearchScope>
    </>
  );
}
