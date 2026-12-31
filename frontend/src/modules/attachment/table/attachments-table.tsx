// review:unreviewed

import { useQuery } from '@tanstack/react-query';
import { PaperclipIcon } from 'lucide-react';
import type { Attachment } from 'sdk';
import { useSearchParams } from '~/hooks/use-search-params';
import { descriptionSheetIdPrefix } from '~/modules/attachment/attachment-description-sheet';
import { filterAttachments, sortAttachments } from '~/modules/attachment/attachments-rows';
import { attachmentsCanonicalOptions, useAttachmentUpdateMutation } from '~/modules/attachment/query';
import { attachmentsSearchDefaults, attachmentsSearchSchema } from '~/modules/attachment/search-params-schemas';
import { AttachmentsTableBar } from '~/modules/attachment/table/attachments-bar';
import { useAttachmentsColumns } from '~/modules/attachment/table/attachments-columns';
import type { CellEdit } from '~/modules/common/data-grid/types';
import { DataTable, rowKeyById } from '~/modules/common/data-table/data-table';
import { orderBySort } from '~/modules/common/data-table/order-by-sort';
import { tableBarFilters } from '~/modules/common/data-table/table-bar-shell';
import { useRowSelection } from '~/modules/common/data-table/use-row-selection';
import { SearchScope } from '~/modules/common/match-highlight/match-terms';
import { useSheetRowId } from '~/modules/common/sheeter/use-sheet-row-id';
import { channelOrganizationId } from '~/modules/entities/channel-organization-id';
import type { EnrichedChannel } from '~/modules/entities/types';
import { useSharingRowId } from '~/modules/share/share-dialog';

export interface AttachmentsTableProps {
  channel: EnrichedChannel;
}

export function AttachmentsTable({ channel }: AttachmentsTableProps) {
  const { search, setSearch } = useSearchParams({ schema: attachmentsSearchSchema, defaults: attachmentsSearchDefaults });

  const organizationId = channelOrganizationId(channel);
  const updateAttachment = useAttachmentUpdateMutation(organizationId);

  const { q, orderBy, kinds, shared } = search;

  const columnState = useAttachmentsColumns();
  const { sortColumns, setSortColumns: onSortColumnsChange } = orderBySort(orderBy, setSearch);

  // The canonical query holds every row, and the background fill prefetches it: search, filters and sort run on this device, offline too.
  const { data, isLoading, isFetching, error, refetch } = useQuery(attachmentsCanonicalOptions({ organizationId }));
  const sorted = data && sortAttachments(data.results, orderBy);
  const rows = sorted && filterAttachments(sorted, { q, kinds, shared });
  // A failed refresh keeps the held list in place: an empty search result is no error.
  const paging = { isLoading, isFetching, error: data ? null : error, retry: () => refetch(), hasNextPage: false };
  const filters = tableBarFilters({ searchVars: search, setSearch, reset: { q: '', kinds: [], shared: undefined } });
  const selection = useRowSelection(rows);
  const sharingId = useSharingRowId('attachment');
  const describedId = useSheetRowId(descriptionSheetIdPrefix);

  const onCellEdit = (attachment: Attachment, { columnKey }: CellEdit) => {
    if (columnKey === 'name') updateAttachment.mutate({ id: attachment.id, ops: { name: attachment.name } });
  };

  return (
    <>
      <AttachmentsTableBar
        searchVars={{ q, orderBy, kinds, shared }}
        total={rows ? rows.length : null}
        {...{ channel, selection, filters, setSearch, columnState }}
      />
      <SearchScope q={q}>
        <DataTable<Attachment>
          {...{
            resource: 'c:attachment',
            rows,
            onCellEdit,
            rowKeyGetter: rowKeyById,
            columns: columnState.columns,
            paging,
            isFiltered: filters.isFiltered,
            onResetFilters: filters.onResetFilters,
            offlineNoResultsText: 'c:offline.searched_device.text',
            selection,
            currentRowKey: sharingId ?? describedId,
            sortColumns,
            onSortColumnsChange,
            emptyIcon: PaperclipIcon,
          }}
        />
      </SearchScope>
    </>
  );
}
