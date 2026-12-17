// review:unreviewed

import { useTranslation } from 'react-i18next';
import type { Submission } from 'sdk';
import { checkboxColumn } from '~/modules/common/data-grid/checkbox-column';
import { dateColumn, emailColumn } from '~/modules/common/data-table/columns';
import type { TableColumn } from '~/modules/common/data-table/types';
import { useColumnVisibility } from '~/modules/common/data-table/use-column-visibility';
import { StatusDot } from '~/modules/common/status-dot';
import { TooltipButton } from '~/modules/common/tooltip-button';

export const useColumns = () => {
  const { t } = useTranslation();

  const columns: TableColumn<Submission>[] = [
    checkboxColumn(),
    {
      key: 'kind',
      name: t('c:submission_type'),
      sortable: true,
      resizable: true,
      width: 160,
      renderCell: ({ row: { kind, invited } }) => {
        const status = invited ? t('c:pending') : t('c:not_processed');
        return (
          <div className="flex items-center gap-2">
            {t(`c:${kind}`)}
            {kind === 'waitlist' && (
              <TooltipButton toolTipContent={status}>
                <StatusDot variant={invited ? 'warning' : 'muted'} pulse={false} label={status} />
              </TooltipButton>
            )}
          </div>
        );
      },
    },
    emailColumn({ name: t('c:email') }),
    {
      key: 'message',
      name: t('c:message'),
      minBreakpoint: 'md',
      resizable: true,
      minWidth: 200,
      placeholderValue: '-',
      renderCell: ({ row }) => (row.message ? <span className="leading-5 whitespace-pre-line">{row.message}</span> : null),
    },
    dateColumn('createdAt', { name: t('c:created_at') }),
  ];

  return useColumnVisibility(columns);
};
