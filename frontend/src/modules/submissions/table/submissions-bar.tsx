// review:unreviewed

import { PartyPopperIcon, TrashIcon } from 'lucide-react';
import { useRef } from 'react';
import { useTranslation } from 'react-i18next';
import type { Submission } from 'sdk';
import { appConfig } from 'shared';
import { openDeleteDialog } from '~/modules/common/confirm/open-confirm';
import { TableBarButton } from '~/modules/common/data-table/table-bar-button';
import { TableBarShell } from '~/modules/common/data-table/table-bar-shell';
import type { BaseTableBarProps } from '~/modules/common/data-table/types';
import { awaitsApproval, openApproveDialog } from '~/modules/submissions/approve-submissions';
import { DeleteSubmissions } from '~/modules/submissions/delete-submissions';
import { fetchSubmissionsForExport } from '~/modules/submissions/query';
import type { SubmissionsSearch } from '~/modules/submissions/types';
import { useListQueryTotal } from '~/query/lists/use-list-query-total';

type SubmissionsTableBarProps = BaseTableBarProps<Submission, SubmissionsSearch>;

export function SubmissionsTableBar({ selection, queryKey, searchVars, filters, columnState }: SubmissionsTableBarProps) {
  const { t } = useTranslation();
  const total = useListQueryTotal(queryKey);

  const deleteButtonRef = useRef<HTMLButtonElement>(null);
  const approveButtonRef = useRef<HTMLButtonElement>(null);

  const uninvited = selection.rows.filter(awaitsApproval);

  const confirmDelete = () =>
    openDeleteDialog({
      id: 'delete-submissions',
      triggerRef: deleteButtonRef,
      resource: 'c:submission',
      count: selection.rows.length,
      content: <DeleteSubmissions submissions={selection.rows} onDeleted={selection.clear} />,
    });

  return (
    <TableBarShell
      {...{ filters, searchVars, total }}
      resource="c:submission"
      searchName="submissionSearch"
      viewMenu={{
        ...columnState,
        export: {
          filename: `${appConfig.slug}-submissions`,
          fetchRows: (page) => fetchSubmissionsForExport(searchVars, page),
          selectedRows: selection.rows,
        },
      }}
      selection={selection}
      selectionActions={
        <>
          {uninvited.length > 0 && (
            <TableBarButton
              ref={approveButtonRef}
              badge={uninvited.length < selection.rows.length ? uninvited.length : undefined}
              variant="success"
              label={t('c:approve')}
              icon={PartyPopperIcon}
              onClick={() => openApproveDialog(approveButtonRef, { submissions: uninvited, onApproved: selection.clear })}
            />
          )}
          <TableBarButton ref={deleteButtonRef} variant="destructive" icon={TrashIcon} label={t('c:delete')} onClick={confirmDelete} />
        </>
      }
    />
  );
}
