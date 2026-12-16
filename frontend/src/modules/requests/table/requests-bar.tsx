// review:unreviewed

import { PartyPopperIcon, TrashIcon } from 'lucide-react';
import { useRef } from 'react';
import { useTranslation } from 'react-i18next';
import type { Request } from 'sdk';
import { appConfig } from 'shared';
import { openDeleteDialog } from '~/modules/common/confirm/open-confirm';
import { TableBarButton } from '~/modules/common/data-table/table-bar-button';
import { TableBarShell, tableBarFilters } from '~/modules/common/data-table/table-bar-shell';
import type { BaseTableBarProps } from '~/modules/common/data-table/types';
import { DeleteRequests } from '~/modules/requests/delete-requests';
import { fetchRequestsForExport, useSendApprovalInviteMutation } from '~/modules/requests/query';
import type { RequestsRouteSearchParams } from '~/modules/requests/types';
import { useListQueryTotal } from '~/query/lists/use-list-query-total';

type RequestsTableBarProps = BaseTableBarProps<Request, RequestsRouteSearchParams>;

export function RequestsTableBar({ selected, queryKey, searchVars, setSearch, columnState, clearSelection }: RequestsTableBarProps) {
  const { t } = useTranslation();
  const total = useListQueryTotal(queryKey);

  const deleteButtonRef = useRef<HTMLButtonElement>(null);

  const uninvited = selected.filter((request) => request.kind === 'waitlist' && !request.invited);

  const barFilters = tableBarFilters({ searchVars, setSearch, clearSelection, reset: { q: '' } });

  const { mutate: invite } = useSendApprovalInviteMutation();

  const confirmDelete = () =>
    openDeleteDialog({
      id: 'delete-requests',
      triggerRef: deleteButtonRef,
      resource: 'c:request',
      count: selected.length,
      content: <DeleteRequests requests={selected} onDeleted={clearSelection} />,
    });

  const inviteSelected = () => invite(uninvited, { onSuccess: clearSelection });

  return (
    <TableBarShell
      {...barFilters}
      {...{ searchVars, total }}
      resource="c:request"
      searchName="requestSearch"
      viewMenu={{ ...columnState, export: { filename: `${appConfig.slug}-requests`, fetchRows: (page) => fetchRequestsForExport(searchVars, page) } }}
      selection={{
        count: selected.length,
        onClear: clearSelection,
        children: (
          <>
            {uninvited.length > 0 && (
              <TableBarButton
                badge={uninvited.length < selected.length ? uninvited.length : undefined}
                variant="success"
                label={t('c:invite')}
                icon={PartyPopperIcon}
                onClick={inviteSelected}
              />
            )}
            <TableBarButton ref={deleteButtonRef} variant="destructive" icon={TrashIcon} label={t('c:delete')} onClick={confirmDelete} />
          </>
        ),
      }}
    />
  );
}
