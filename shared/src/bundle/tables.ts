import { spreadsheetCsv } from './csv.ts';
import type { BundleTextEntry } from './entries.ts';

/** A spreadsheet cell as a value: the writer formats it, a CSV as text and a workbook in a cell type of its own. */
export type BundleTableCell = string | number | boolean | Date | readonly string[] | null | undefined;

/** One table of an export: a section's cells under its columns, with no rows where every row failed its cells. */
export interface BundleTable {
  /** Unique among an export's tables: the file's base name, and the sheet's name in a file that holds several. */
  name: string;
  entityType: string;
  columns: readonly string[];
  rows: readonly (readonly BundleTableCell[])[];
}

/** An entry a table writer writes: text for now; a binary entry joins this union with the first workbook writer. */
export type BundleTableEntry = BundleTextEntry;

/** A file a table writer wrote, and the names of the tables it holds: one, or several as sheets. */
export interface BundleTableFile {
  entry: BundleTableEntry;
  tables: readonly string[];
}

/** Writes every table of an export into exactly one of its files, text files only for now; a `Date` cell is an instant, written as its UTC time. */
export type BundleTableWriter = (
  tables: readonly BundleTable[],
  options: { signal: AbortSignal },
) => readonly BundleTableFile[] | Promise<readonly BundleTableFile[]>;

/** A stored moment as a cell: a date where it parses, else the text as stored. */
export const tableDate = (stored: string | null | undefined): Date | string | null => {
  if (!stored) return null;
  const moment = new Date(stored);
  return Number.isNaN(moment.getTime()) ? stored : moment;
};

// `YYYY-MM-DD HH:mm:ss` in UTC: a spreadsheet opens it as a date and time
const csvDateTime = (moment: Date) => (Number.isNaN(moment.getTime()) ? null : moment.toISOString().slice(0, 19).replace('T', ' '));

const csvValue = (cell: BundleTableCell) => {
  if (cell instanceof Date) return csvDateTime(cell);
  if (typeof cell === 'boolean') return cell ? 'yes' : 'no';
  // `NaN` or `Infinity` in a cell reads as text a spreadsheet cannot count with
  if (typeof cell === 'number' && !Number.isFinite(cell)) return null;
  return cell;
};

/** The template's writer: a `<name>.csv` per table, after a byte order mark, its text guarded against formulas. */
export const csvTableWriter: BundleTableWriter = (tables) =>
  tables.map(({ name, columns, rows }) => ({
    entry: {
      path: `${name}.csv`,
      text: spreadsheetCsv(
        columns,
        rows.map((cells) => cells.map(csvValue)),
      ),
    },
    tables: [name],
  }));
