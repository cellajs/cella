import { utf8Length } from './entries.ts';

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
export const rowsToCsv = (header: readonly unknown[], rows: readonly (readonly unknown[])[]): string =>
  [header, ...rows].map((cells) => cells.map(csvCell).join(',')).join('\n');

/** `rowsToCsv` after a byte order mark: Excel reads a CSV without one in the system's legacy code page. */
export const spreadsheetCsv = (header: readonly unknown[], rows: readonly (readonly unknown[])[]): string => `\uFEFF${rowsToCsv(header, rows)}`;

/** JSON Lines: one JSON value per line, each line ending in a line break. */
export const jsonLines = (rows: readonly unknown[]): string => rows.map((row) => `${JSON.stringify(row)}\n`).join('');

/** JSON Lines in parts of at most `maxPartBytes` UTF-8 bytes each, a longer line alone in its part; none for no rows. */
export const jsonLinesParts = (rows: readonly unknown[], maxPartBytes: number): string[] => {
  const parts: string[] = [];
  let lines: string[] = [];
  let bytes = 0;
  for (const row of rows) {
    const line = `${JSON.stringify(row)}\n`;
    const lineBytes = utf8Length(line);
    if (lines.length && bytes + lineBytes > maxPartBytes) {
      parts.push(lines.join(''));
      lines = [];
      bytes = 0;
    }
    lines.push(line);
    bytes += lineBytes;
  }
  if (lines.length) parts.push(lines.join(''));
  return parts;
};
