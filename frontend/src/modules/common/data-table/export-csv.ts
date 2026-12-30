// review:unreviewed

import { spreadsheetCsv } from '~/modules/bundle/helpers/spreadsheet-csv';
import type { TableColumn } from '~/modules/common/data-table/types';
import { downloadFile } from '~/utils/download-file';

// biome-ignore lint/suspicious/noExplicitAny: rows of any entity, read by column key.
type Row = Record<string, any>;

export function exportToCsv<R extends Row>(columns: TableColumn<R>[], rows: R[], fileName: string) {
  if (!rows.length) return;

  const shown = columns.filter(isExportedColumn);
  const csv = spreadsheetCsv(
    shown.map((column) => String(column.name)),
    formatRows(rows, shown),
  );
  downloadFile(fileName, new Blob([csv], { type: 'text/csv;charset=utf-8;' }));
}

const formatRows = <R extends Row>(rows: R[], columns: TableColumn<R>[]): (string | number)[][] =>
  rows.map((row) => columns.map((column) => (column.exportValue ? column.exportValue(row) : row[column.key]) ?? '-'));

/** Selection and action columns have an empty name. */
const isExportedColumn = <R extends Row>(column: TableColumn<R>) => !column.hidden && column.name !== '';
