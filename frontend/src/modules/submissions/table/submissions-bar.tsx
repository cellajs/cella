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
import { dialoger } from '~/modules/common/dialoger/dialoger-store';
import { ApproveSubmissions } from '~/modules/submissions/approve-submissions';
import { DeleteSubmissions } from '~/modules/submissions/delete-submissions';
import { fetchSubmissionsForExport } from '~/modules/submissions/query';
import type { SubmissionsRouteSearchParams } from '~/modules/submissions/types';
import { useListQueryTotal } from '~/query/lists/use-list-query-total';

type SubmissionsTableBarProps = BaseTableBarProps<Submission, SubmissionsRouteSearchParams>;

export function SubmissionsTableBar({ selection, queryKey, searchVars, filters, columnState }: SubmissionsTableBarProps) {
  const { t } = useTranslation();
  const total = useListQueryTotal(queryKey);

  const deleteButtonRef = useRef<HTMLButtonElement>(null);
  const approveButtonRef = useRef<HTMLButtonElement>(null);

  const uninvited = selection.rows.filter((submission) => submission.kind === 'waitlist' && !submission.invited);

  const confirmDelete = () =>
    openDeleteDialog({
      id: 'delete-submissions',
      triggerRef: deleteButtonRef,
      resource: 'c:submission',
      count: selection.rows.length,
      content: <DeleteSubmissions submissions={selection.rows} onDeleted={selection.clear} />,
    });

  const openApprove = () =>
    dialoger.getState().create(<ApproveSubmissions submissions={uninvited} onApproved={selection.clear} />, {
      id: 'approve-submissions',
      triggerRef: approveButtonRef,
      className: 'sm:max-w-xl',
      title: t('c:approve_waitlist', { count: uninvited.length }),
    });

  return (
    <TableBarShell
      {...{ filters, searchVars, total, queryKey }}
      resource="c:submission"
      searchName="submissionSearch"
      viewMenu={{
        ...columnState,
        export: { filename: `${appConfig.slug}-submissions`, fetchRows: (page) => fetchSubmissionsForExport(searchVars, page) },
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
              onClick={openApprove}
            />
          )}
          <TableBarButton ref={deleteButtonRef} variant="destructive" icon={TrashIcon} label={t('c:delete')} onClick={confirmDelete} />
        </>
      }
    />
  );
}
