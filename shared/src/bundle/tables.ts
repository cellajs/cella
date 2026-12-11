// review status:unreviewed

/** A spreadsheet cell as a value, which `csvValue` writes as text. */
export type BundleTableCell = string | number | boolean | Date | readonly string[] | null | undefined;

/** A stored moment as a cell: a date where it parses, else the text as stored. */
export const tableDate = (stored: string | null | undefined): Date | string | null => {
  if (!stored) return null;
  const moment = new Date(stored);
  return Number.isNaN(moment.getTime()) ? stored : moment;
};

/** Text a spreadsheet runs as a formula (CWE-1236); a lone character runs nothing. */
const formulaStart = /^[=+\-@\t\r]./s;

/** Quotes per RFC 4180; a leading `'` makes a spreadsheet open formula-like text as text. */
const csvCell = (value: unknown): string => {
  if (value === null || value === undefined) return '';
  const joined = Array.isArray(value) ? value.join(', ') : String(value);
  const text = typeof value !== 'number' && formulaStart.test(joined) ? `'${joined}` : joined;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

/** The rows as CSV after a byte order mark: Excel reads a CSV without one in the system's legacy code page. */
export const spreadsheetCsv = (header: readonly unknown[], rows: readonly (readonly unknown[])[]): string =>
  `\uFEFF${[header, ...rows].map((cells) => cells.map(csvCell).join(',')).join('\n')}`;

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
