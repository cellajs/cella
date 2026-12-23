// review:unreviewed

import { useQuery } from '@tanstack/react-query';
import { PaperclipIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { Attachment } from 'sdk';
import { zAttachment } from 'sdk/zod.gen';
import { useSearchParams } from '~/hooks/use-search-params';
import { attachmentsCanonicalOptions, attachmentsListQueryOptions, useAttachmentUpdateMutation } from '~/modules/attachment/query';
import { attachmentsSearchDefaults, attachmentsSearchSchema } from '~/modules/attachment/search-params-schemas';
import { AttachmentsTableBar } from '~/modules/attachment/table/attachments-bar';
import { useColumns } from '~/modules/attachment/table/attachments-columns';
import { ContentPlaceholder } from '~/modules/common/content-placeholder';
import type { CellEdit } from '~/modules/common/data-grid/types';
import { DataTable, rowKeyById } from '~/modules/common/data-table/data-table';
import { orderBySort } from '~/modules/common/data-table/order-by-sort';
import { tableBarFilters } from '~/modules/common/data-table/table-bar-shell';
import { useRowSelection } from '~/modules/common/data-table/use-row-selection';
import { SearchScope } from '~/modules/common/match-highlight/match-terms';
import { channelOrganizationId } from '~/modules/entities/channel-organization-id';
import type { EnrichedChannel } from '~/modules/entities/types';
import { useSharingRowId } from '~/modules/share/share-dialog';
import { useInfiniteRows } from '~/query/lists/use-infinite-rows';

const [defaultField, defaultOrder = 'asc'] = attachmentsSearchDefaults.orderBy.split(' ');
const defaultSortKey = zAttachment.keyof().parse(defaultField);

/** Sorts canonical rows in the server's default order; defined outside the component to keep `select` stable. */
function selectUnfilteredRows({ results }: { results: Attachment[] }) {
  const direction = defaultOrder === 'asc' ? 1 : -1;
  const value = (row: Attachment) => String(row[defaultSortKey]);
  return [...results].sort((a, b) => (value(a) < value(b) ? -direction : value(a) > value(b) ? direction : 0));
}

export interface AttachmentsTableProps {
  channel: EnrichedChannel;
}

export function AttachmentsTable({ channel }: AttachmentsTableProps) {
  const { t } = useTranslation();
  const { search, setSearch } = useSearchParams({ schema: attachmentsSearchSchema, defaults: attachmentsSearchDefaults });

  const organizationId = channelOrganizationId(channel);
  const updateAttachment = useAttachmentUpdateMutation(channel.tenantId, organizationId);

  const { q, orderBy, kinds, shared } = search;

  const columnState = useColumns();
  const { sortColumns, setSortColumns: onSortColumnsChange } = orderBySort(orderBy, setSearch);

  // The unfiltered list uses the canonical query, which the background fill prefetches.
  const unfiltered = !q && kinds.length === 0 && !shared && orderBy === attachmentsSearchDefaults.orderBy;

  const canonicalOptions = attachmentsCanonicalOptions({ tenantId: channel.tenantId, organizationId });
  const canonical = useQuery({ ...canonicalOptions, enabled: unfiltered, select: selectUnfilteredRows });

  const queryOptions = attachmentsListQueryOptions({ tenantId: channel.tenantId, organizationId, q, orderBy, kinds, shared });
  // No placeholder: after the unfiltered list it would be an earlier search's answer. The table keeps the rows it showed.
  const filtered = useInfiniteRows({ ...queryOptions, enabled: !unfiltered, placeholderData: undefined });

  // The canonical query holds every row: its paging has no next page.
  const { isLoading, isFetching, error } = canonical;
  const paging = unfiltered ? { isLoading, isFetching, error, hasNextPage: false } : filtered.paging;
  const rows = unfiltered ? canonical.data : filtered.rows;
  const filters = tableBarFilters({ searchVars: search, setSearch, reset: { q: '', kinds: [], shared: undefined } });
  const selection = useRowSelection(rows);
  const sharingId = useSharingRowId('attachment');

  const onCellEdit = (attachment: Attachment, { columnKey }: CellEdit) => {
    if (columnKey === 'name') updateAttachment.mutate({ id: attachment.id, ops: { name: attachment.name } });
  };

  const emptyContent = <ContentPlaceholder icon={PaperclipIcon} title="c:no_resource_yet" titleOptions={{ resource: t('c:attachment_other') }} />;

  return (
    <>
      <AttachmentsTableBar
        searchVars={{ q, orderBy, kinds, shared }}
        queryKey={unfiltered ? canonicalOptions.queryKey : queryOptions.queryKey}
        {...{ channel, selection, filters, setSearch, columnState }}
      />
      <SearchScope q={q}>
        <DataTable<Attachment>
          {...{
            rows,
            onCellEdit,
            rowKeyGetter: rowKeyById,
            columns: columnState.columns,
            paging,
            isFiltered: filters.isFiltered,
            onResetFilters: filters.onResetFilters,
            selection,
            currentRowKey: sharingId,
            sortColumns,
            onSortColumnsChange,
            emptyContent,
          }}
        />
      </SearchScope>
    </>
  );
}
