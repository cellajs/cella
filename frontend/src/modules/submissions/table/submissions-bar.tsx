// review:unreviewed

import { PartyPopperIcon, TrashIcon } from 'lucide-react';
import { useRef } from 'react';
import { useTranslation } from 'react-i18next';
import type { Submission } from 'sdk';
import { appConfig } from 'shared';
import { openDeleteDialog } from '~/modules/common/confirm/open-confirm';
import { TableBarButton } from '~/modules/common/data-table/table-bar-button';
import { TableBarShell, tableBarFilters } from '~/modules/common/data-table/table-bar-shell';
import type { BaseTableBarProps } from '~/modules/common/data-table/types';
import { DeleteSubmissions } from '~/modules/submissions/delete-submissions';
import { fetchSubmissionsForExport, useSendApprovalInviteMutation } from '~/modules/submissions/query';
import type { SubmissionsRouteSearchParams } from '~/modules/submissions/types';
import { useListQueryTotal } from '~/query/lists/use-list-query-total';

type SubmissionsTableBarProps = BaseTableBarProps<Submission, SubmissionsRouteSearchParams>;

export function SubmissionsTableBar({ selected, queryKey, searchVars, setSearch, columnState, clearSelection }: SubmissionsTableBarProps) {
  const { t } = useTranslation();
  const total = useListQueryTotal(queryKey);

  const deleteButtonRef = useRef<HTMLButtonElement>(null);

  const uninvited = selected.filter((submission) => submission.kind === 'waitlist' && !submission.invited);

  const barFilters = tableBarFilters({ searchVars, setSearch, clearSelection, reset: { q: '' } });

  const { mutate: invite } = useSendApprovalInviteMutation();

  const confirmDelete = () =>
    openDeleteDialog({
      id: 'delete-submissions',
      triggerRef: deleteButtonRef,
      resource: 'c:submission',
      count: selected.length,
      content: <DeleteSubmissions submissions={selected} onDeleted={clearSelection} />,
    });

  const inviteSelected = () => invite(uninvited, { onSuccess: clearSelection });

  return (
    <TableBarShell
      {...barFilters}
      {...{ searchVars, total }}
      resource="c:submission"
      searchName="submissionSearch"
      viewMenu={{
        ...columnState,
        export: { filename: `${appConfig.slug}-submissions`, fetchRows: (page) => fetchSubmissionsForExport(searchVars, page) },
      }}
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
