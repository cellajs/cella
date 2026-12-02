import type { BundleTableCell } from './tables.ts';

/** Text a spreadsheet runs as a formula (CWE-1236); one character alone, such as the `-` of a missing value, runs nothing. */
const formulaStart = /^[=+\-@\t\r]./s;

/**
 * A cell with a comma, quote or line break is quoted with its quotes doubled (RFC 4180); a list is one cell. Text that
 * starts like a formula gets a leading `'`, which a spreadsheet opens as text; a number stays a number.
 */
const csvCell = (value: unknown): string => {
  if (value === null || value === undefined) return '';
  const joined = Array.isArray(value) ? value.join(', ') : String(value);
  const text = typeof value !== 'number' && formulaStart.test(joined) ? `'${joined}` : joined;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

/** A CSV document of a header row and body rows, one line each; a missing value is an empty cell. */
const rowsToCsv = (header: readonly unknown[], rows: readonly (readonly unknown[])[]): string =>
  [header, ...rows].map((cells) => cells.map(csvCell).join(',')).join('\n');

/** `rowsToCsv` after a byte order mark: Excel reads a CSV without one in the system's legacy code page. */
export const spreadsheetCsv = (header: readonly unknown[], rows: readonly (readonly unknown[])[]): string => `﻿${rowsToCsv(header, rows)}`;

// `YYYY-MM-DD HH:mm:ss` in UTC: a spreadsheet opens it as a date and time
const csvDateTime = (moment: Date) => (Number.isNaN(moment.getTime()) ? null : moment.toISOString().slice(0, 19).replace('T', ' '));

/** A table cell as `spreadsheetCsv` takes it: a date as its UTC time, a boolean as `yes` or `no`. */
export const csvValue = (cell: BundleTableCell) => {
  if (cell instanceof Date) return csvDateTime(cell);
  if (typeof cell === 'boolean') return cell ? 'yes' : 'no';
  // `NaN` or `Infinity` in a cell reads as text a spreadsheet cannot count with
  if (typeof cell === 'number' && !Number.isFinite(cell)) return null;
  return cell;
};
