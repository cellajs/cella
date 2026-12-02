/** A spreadsheet cell as a value, which `csvValue` writes as text. */
export type BundleTableCell = string | number | boolean | Date | readonly string[] | null | undefined;

/** A stored moment as a cell: a date where it parses, else the text as stored. */
export const tableDate = (stored: string | null | undefined): Date | string | null => {
  if (!stored) return null;
  const moment = new Date(stored);
  return Number.isNaN(moment.getTime()) ? stored : moment;
};
