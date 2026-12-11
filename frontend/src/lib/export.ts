// review status:unreviewed

import i18n from 'i18next';
import { spreadsheetCsv } from 'shared/bundle/tables';
import type { ColumnOrColumnGroup } from '~/modules/common/data-table/types';

// biome-ignore lint/suspicious/noExplicitAny: rows of any entity, read by column key.
type Row = Record<string, any>;

export const exportDate = (date?: string | number | Date | null) =>
  date ? new Date(date).toLocaleString(i18n.language, { dateStyle: 'medium', timeStyle: 'short' }) : null;

export function exportToCsv<R extends Row>(columns: ColumnOrColumnGroup<R>[], rows: R[], fileName: string) {
  if (!rows.length) return;

  const shown = columns.filter(isExportedColumn);
  const csv = spreadsheetCsv(
    shown.map((column) => String(column.name)),
    formatRows(rows, shown),
  );
  downloadFile(fileName, new Blob([csv], { type: 'text/csv;charset=utf-8;' }));
}

const formatRows = <R extends Row>(rows: R[], columns: ColumnOrColumnGroup<R>[]): (string | number)[][] =>
  rows.map((row) => columns.map((column) => (column.exportValue ? column.exportValue(row) : row[column.key]) ?? '-'));

/** Selection and action columns have an empty name. */
const isExportedColumn = <R extends Row>(column: ColumnOrColumnGroup<R>) => !column.hidden && column.name !== '';

export function downloadFile(fileName: string, data: Blob) {
  const downloadLink = document.createElement('a');
  downloadLink.download = fileName;
  const url = URL.createObjectURL(data);
  downloadLink.href = url;
  downloadLink.click();
  // Safari aborts a download whose blob URL is revoked in the same task.
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
