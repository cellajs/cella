import i18n from 'i18next';
import { spreadsheetCsv } from 'shared/bundle/csv';
import type { ColumnOrColumnGroup } from '~/modules/common/data-table/types';

// biome-ignore lint/suspicious/noExplicitAny: rows of any entity, read by column key.
type Row = Record<string, any>;

/** A date as an export writes it, for a column's `exportValue`; a missing date stays missing. */
export const exportDate = (date?: string | number | Date | null) =>
  date ? new Date(date).toLocaleString(i18n.language, { dateStyle: 'medium', timeStyle: 'short' }) : null;

/** Exports visible table columns/rows to a downloadable CSV file. */
export function exportToCsv<R extends Row>(columns: ColumnOrColumnGroup<R>[], rows: R[], fileName: string) {
  if (!rows.length) return;

  const { header, body } = toTable(columns, rows);
  downloadFile(fileName, new Blob([spreadsheetCsv(header, body)], { type: 'text/csv;charset=utf-8;' }));
}

/** The header row and the body rows of the columns the export shows. */
const toTable = <R extends Row>(columns: ColumnOrColumnGroup<R>[], rows: R[]) => {
  const shown = columns.filter(isExportedColumn);
  return { header: shown.map((column) => String(column.name)), body: formatRows(rows, shown) };
};

const formatRows = <R extends Row>(rows: R[], columns: ColumnOrColumnGroup<R>[]): (string | number)[][] =>
  rows.map((row) => columns.map((column) => (column.exportValue ? column.exportValue(row) : row[column.key]) ?? '-'));

/** A column the export shows: the table shows it and it has a name (selection and action columns have none). */
const isExportedColumn = <R extends Row>(column: ColumnOrColumnGroup<R>) => !column.hidden && column.name !== '';

/** Saves a blob as a file through a download link. */
export function downloadFile(fileName: string, data: Blob) {
  const downloadLink = document.createElement('a');
  downloadLink.download = fileName;
  const url = URL.createObjectURL(data);
  downloadLink.href = url;
  downloadLink.click();
  // Safari aborts a download whose blob URL is revoked in the same task.
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** Fetches a URL and saves it as a file (`file` when unnamed); false when the fetch fails. */
export async function downloadUrl(url: string, fileName?: string) {
  const blob = await fetch(url)
    .then((response) => (response.ok ? response.blob() : null))
    .catch(() => null);
  if (blob) downloadFile(fileName || 'file', blob);
  return !!blob;
}
