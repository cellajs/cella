// review:unreviewed

import { TrashIcon } from 'lucide-react';
import { useRef } from 'react';
import { useTranslation } from 'react-i18next';
import type { ChannelEntityType } from 'shared';
import { openDeleteDialog } from '~/modules/common/confirm/open-confirm';
import type { TableBarAction } from '~/modules/common/data-table/table-bar-action-button';
import { TableBarButton } from '~/modules/common/data-table/table-bar-button';
import { TableBarShell } from '~/modules/common/data-table/table-bar-shell';
import type { BaseTableBarProps } from '~/modules/common/data-table/types';
import { DeleteChannels, type DeleteChannelsProps } from '~/modules/entities/delete-channels';
import { EntityViewToggle } from '~/modules/entities/entity-grid/entity-view-toggle';
import type { EnrichedChannel } from '~/modules/entities/types';
import { useArchivedSearchFilter } from '~/modules/entities/use-archived-search-filter';
import { useCan } from '~/modules/entities/use-can';
import { useListQueryTotal } from '~/query/lists/use-list-query-total';

interface ChannelsTableBarProps<TRow extends EnrichedChannel>
  extends BaseTableBarProps<TRow, { q?: string; onlyArchived?: boolean }>,
    Pick<DeleteChannelsProps<TRow>, 'send'> {
  channelType: ChannelEntityType;
  action?: TableBarAction;
  /** Offers the list's archived rows; its API takes `onlyArchived`. */
  archivedFilter?: boolean;
}

/** @public */
export function ChannelsTableBar<TRow extends EnrichedChannel>({
  channelType,
  send,
  action,
  archivedFilter,
  selection,
  queryKey,
  searchVars,
  filters,
  setSearch,
  columnState,
}: ChannelsTableBarProps<TRow>) {
  const { t } = useTranslation();
  const can = useCan();

  const total = useListQueryTotal(queryKey);
  const byArchived = useArchivedSearchFilter({ value: searchVars.onlyArchived, onChange: (onlyArchived) => setSearch({ onlyArchived }) });

  const deleteButtonRef = useRef<HTMLButtonElement>(null);
  const deletable = selection.rows.filter((row) => can('delete', channelType, row));

  const confirmDelete = () =>
    openDeleteDialog({
      id: `delete-${channelType}-selection`,
      triggerRef: deleteButtonRef,
      resource: `c:${channelType}`,
      count: deletable.length,
      content: <DeleteChannels channels={deletable} send={send} onDeleted={selection.clear} />,
    });

  return (
    <TableBarShell
      {...{ filters, searchVars, total, queryKey, action, selection }}
      resource={`c:${channelType}`}
      searchName={`${channelType}Search`}
      searchFilters={archivedFilter ? byArchived : undefined}
      viewMenu={columnState}
      controls={<EntityViewToggle />}
      selectionActions={
        deletable.length > 0 && (
          <TableBarButton
            ref={deleteButtonRef}
            variant="destructive"
            onClick={confirmDelete}
            badge={deletable.length < selection.rows.length ? deletable.length : undefined}
            icon={TrashIcon}
            label={t('c:delete')}
          />
        )
      }
    />
  );
}
