// review:unreviewed

import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useOfflineShown } from '~/hooks/use-offline-shown';
import { useOnlineManager } from '~/hooks/use-online-manager';
import { exportToCsv } from '~/modules/common/data-table/export-csv';
import type { TableColumn } from '~/modules/common/data-table/types';
import type { ViewMenuExport } from '~/modules/common/data-table/view-menu';
import { countText } from '~/modules/common/search/count-text';
import { toaster } from '~/modules/common/toaster/toaster';
import { fetchWithinRateLimit, readWholeList } from '~/query/lists/read-whole-list';

/** A shorter export shows no toast. */
const exportToastDelayMs = 300;

/** The view menu's export entries and their runner; null without an export to show. */
export function useViewMenuExport<TRow extends object>(exportOptions: ViewMenuExport<TRow> | undefined, columns: TableColumn<TRow>[] | undefined) {
  const { t } = useTranslation();
  const isOnline = useOnlineManager();
  const offlineShown = useOfflineShown();
  // One export at a time: while an export reads its pages, the export items wait and a second press does nothing
  const [isExporting, setIsExporting] = useState(false);

  if (!exportOptions) return null;
  const csv = 'fetchRows' in exportOptions ? exportOptions : null;
  if (csv && !columns) return null;

  const download = (rows: TRow[]) => {
    if (csv && columns) exportToCsv(columns, rows, `${csv.filename}.csv`);
  };

  // Null exports every row of the list
  const run = (rows: TRow[] | null) => {
    if ('onExport' in exportOptions) return exportOptions.onExport(rows);
    if (rows) return download(rows);
    if (isExporting) return;
    setIsExporting(true);
    // The menu has closed: the toast stays until the file is there
    const toastId = `export-${exportOptions.filename}`;
    const toastTimer = setTimeout(() => toaster.info(t('c:export.running.text'), { id: toastId, timeout: 0 }), exportToastDelayMs);
    // A promise chain: the React Compiler rejects a `try` without `catch`
    void readWholeList((page) => fetchWithinRateLimit(() => exportOptions.fetchRows(page)), { list: exportOptions.filename })
      // A short or failed read saves nothing: a CSV that misses rows reads as complete
      .then(
        ({ results }) => download(results),
        () => toaster.error(t('c:export.stopped.text')),
      )
      .finally(() => {
        clearTimeout(toastTimer);
        toaster.close(toastId);
        setIsExporting(false);
      });
  };

  // Offline only a CSV of the selection stays enabled: its rows are in memory, other exports read from the server.
  // `waits` shows why an entry is disabled, from when the offline badge shows.
  const selectedRows = exportOptions.selectedRows ?? [];
  const entries = [
    {
      note: exportOptions.count ? countText(t, exportOptions.count) : null,
      rows: null,
      disabled: !isOnline || exportOptions.count?.count === 0,
      waits: offlineShown,
    },
    ...(selectedRows.length
      ? [
          {
            note: t('c:resource_count', { count: selectedRows.length, resource: t('c:selected') }),
            rows: selectedRows,
            disabled: !isOnline && !csv,
            waits: offlineShown && !csv,
          },
        ]
      : []),
  ];
  const format = 'format' in exportOptions ? exportOptions.format : 'CSV';

  return { format, isExporting, entries, run };
}
