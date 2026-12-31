// review:unreviewed

import { PartyPopperIcon, TrashIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { Submission } from 'sdk';
import { useBreakpointBelow } from '~/hooks/use-breakpoints';
import { DeleteQuestion } from '~/modules/common/confirm/popconfirm';
import { checkboxColumn } from '~/modules/common/data-grid/checkbox-column';
import { dateColumn, ellipsisColumn, emailColumn } from '~/modules/common/data-table/columns';
import type { EllipsisOption } from '~/modules/common/data-table/table-ellipsis';
import type { TableColumn } from '~/modules/common/data-table/types';
import { useColumnVisibility } from '~/modules/common/data-table/use-column-visibility';
import { HighlightText } from '~/modules/common/match-highlight/highlight-text';
import { StatusDot } from '~/modules/common/status-dot';
import { awaitsApproval, openApproveDialog } from '~/modules/submissions/approve-submissions';
import { DeleteSubmissions } from '~/modules/submissions/delete-submissions';
import { MessageCell } from '~/modules/submissions/table/message-cell';
import { tw } from '~/utils/tw';

// Beside an open message the other cells stay on the row's first line
const firstLineCellClass = tw('grid grid-rows-(--dg-row-height) content-start');

// A closed message folds to the row's height; an open one grows the row, which the grid measures
const growingRow = { wrapText: true, estimateLines: () => 1 };

interface SubmissionsColumnsOptions {
  openIds: ReadonlySet<string>;
  onToggleMessage: (id: string) => void;
}

export function useSubmissionsColumns({ openIds, onToggleMessage }: SubmissionsColumnsOptions) {
  const { t } = useTranslation();
  // Without room for a message column, the email cell holds the whole submission
  const stacked = useBreakpointBelow('md');

  const cellClass = (row: Submission) => (openIds.has(row.id) ? firstLineCellClass : undefined);
  const messageCellProps = (row: Submission) => ({ email: row.email, open: openIds.has(row.id), onToggle: () => onToggleMessage(row.id) });

  const checkbox = checkboxColumn<Submission>();
  const email = emailColumn<Submission>({ name: t('c:email') });
  const createdAt = dateColumn<Submission>('createdAt', { name: t('c:created_at') });

  const stackedEmail: TableColumn<Submission> = {
    ...email,
    ...growingRow,
    renderCell: (props) => {
      const { row, tabIndex } = props;
      const date = <span className="text-muted-foreground shrink-0">{createdAt.renderCell?.(props)}</span>;
      if (!row.message) {
        return (
          <div className="flex w-full min-w-0 flex-col pl-8 leading-5">
            <span className="flex justify-between gap-2">
              {email.renderCell?.(props)}
              {date}
            </span>
            <span className="text-muted-foreground">
              <SubmissionKind submission={row} />
            </span>
          </div>
        );
      }
      const lead = (
        <span className="flex justify-between gap-2">
          <span className="truncate">
            <HighlightText text={row.email} />
          </span>
          {date}
        </span>
      );
      return <MessageCell {...messageCellProps(row)} message={row.message} tabIndex={tabIndex} lead={lead} />;
    },
  };

  const approve: EllipsisOption<Submission> = {
    label: t('c:approve'),
    icon: PartyPopperIcon,
    onSelect: (row, triggerRef) => openApproveDialog(triggerRef, { submissions: [row] }),
  };
  const remove: EllipsisOption<Submission> = {
    label: t('c:delete'),
    icon: TrashIcon,
    variant: 'destructive',
    confirm: (row) => ({
      title: <DeleteQuestion resource="c:submission" name={row.email} />,
      content: <DeleteSubmissions submissions={[row]} />,
    }),
  };

  const columns: TableColumn<Submission>[] = [
    { ...checkbox, cellClass },
    {
      key: 'kind',
      name: t('c:submission_type'),
      minBreakpoint: 'md',
      sortable: true,
      resizable: true,
      width: 160,
      cellClass,
      renderCell: ({ row }) => <SubmissionKind submission={row} />,
    },
    stacked ? stackedEmail : { ...email, cellClass },
    // A phone shows no checkboxes: a submission is approved and deleted from here
    ellipsisColumn<Submission>((row) => (awaitsApproval(row) ? [approve, remove] : [remove]), { cellClass }),
    {
      key: 'message',
      name: t('c:message'),
      minBreakpoint: 'md',
      resizable: true,
      minWidth: 200,
      placeholderValue: '-',
      ...growingRow,
      // In line with the text beside a message's toggle
      cellClass: (row) => (row.message ? undefined : 'pl-10'),
      renderCell: ({ row, tabIndex }) => row.message && <MessageCell {...messageCellProps(row)} message={row.message} tabIndex={tabIndex} />,
    },
    // Leaves the free width to the address and the message
    { ...createdAt, width: 120, cellClass },
  ];

  return useColumnVisibility(columns);
}

function SubmissionKind({ submission: { kind, invited } }: { submission: Submission }) {
  const { t } = useTranslation();
  const status = invited ? t('c:pending') : t('c:not_processed');
  return (
    <div className="flex items-center gap-2" {...(kind === 'waitlist' && { 'data-tooltip': 'true', 'data-tooltip-content': status })}>
      {t(`c:${kind}`)}
      {kind === 'waitlist' && <StatusDot variant={invited ? 'warning' : 'muted'} pulse={false} label={status} />}
    </div>
  );
}
