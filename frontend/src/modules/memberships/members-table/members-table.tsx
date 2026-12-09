import { UsersIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from '~/hooks/use-search-params';
import { ContentPlaceholder } from '~/modules/common/content-placeholder';
import type { RowsChangeData } from '~/modules/common/data-grid';
import { DataTable, rowKeyById } from '~/modules/common/data-table/data-table';
import { useSortColumns } from '~/modules/common/data-table/sort-columns';
import { useInfiniteRows } from '~/modules/common/data-table/use-infinite-rows';
import { useRowSelection } from '~/modules/common/data-table/use-row-selection';
import { SearchScope } from '~/modules/common/match-highlight/match-scope';
import { channelOrganizationId } from '~/modules/entities/channel-organization-id';
import type { EnrichedChannel } from '~/modules/entities/types';
import { useCan } from '~/modules/entities/use-can';
import { MembersTableBar } from '~/modules/memberships/members-table/members-bar';
import { useColumns } from '~/modules/memberships/members-table/members-columns';
import { membersListQueryOptions } from '~/modules/memberships/query';
import { useMemberUpdateMutation } from '~/modules/memberships/query-mutations';
import { membersSearchDefaults } from '~/modules/memberships/search-params-schemas';
import type { Member, MembersRouteSearchParams } from '~/modules/memberships/types';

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
  const { search, setSearch } = useSearchParams<MembersRouteSearchParams>({ saveDataInSearch: ownsPage, defaults: membersSearchDefaults });

  const { mutate: updateMembership } = useMemberUpdateMutation();

  const { id: channelId, entityType: channelType, tenantId } = channel;
  const organizationId = channelOrganizationId(channel);

  const can = useCan();
  const canUpdate = can('update', channel.entityType, channel);
  // The server allows a member's removal in an archived channel and in the channels below it.
  const canRemove = useCan({ ignoreArchive: true })('delete', channel.entityType, channel);

  const { q, role, orderBy } = search;

  const columnState = useColumns({ canUpdate, canRemove, ownsPage, entityType: channelType });
  const { sortColumns, setSortColumns: onSortColumnsChange } = useSortColumns(orderBy, setSearch);

  // `counts` and `mfa` feed the insight and MFA columns
  const queryOptions = membersListQueryOptions({ channelId, channelType, tenantId, organizationId, ...search, include: 'counts,mfa' });

  const list = useInfiniteRows(queryOptions);
  const { selected, selectedRowIds, onSelectedRowsChange, clearSelection } = useRowSelection(list.rows);

  const onRowsChange = (changedRows: Member[], { indexes, column }: RowsChangeData<Member>) => {
    if (column.key !== 'role') return;

    for (const index of indexes) {
      const { membership } = changedRows[index];
      updateMembership({
        path: { membershipId: membership.id, tenantId, organizationId },
        body: { role: membership.role },
        channelId,
        channelType,
      });
    }
  };

  return (
    <>
      <MembersTableBar
        {...{ channel, selected, setSearch, columnState, clearSelection, ownsPage, canUpdate }}
        searchVars={{ q, role, orderBy }}
        queryKey={queryOptions.queryKey}
      />
      <SearchScope q={q}>
        <DataTable<Member>
          {...{
            ...list,
            onRowsChange,
            rowKeyGetter: rowKeyById,
            columns: columnState.columns,
            enableVirtualization: true,
            isFiltered: role !== undefined || !!q,
            onResetFilters: () => setSearch({ q: '', role: undefined }),
            selectedRows: selectedRowIds,
            onSelectedRowsChange,
            sortColumns,
            onSortColumnsChange,
            NoRowsComponent: <ContentPlaceholder icon={UsersIcon} title="c:no_resource_yet" titleOptions={{ resource: t('c:member_other') }} />,
          }}
        />
      </SearchScope>
    </>
  );
}
