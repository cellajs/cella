const delimiters: readonly string[] = [',', ';', '\t'];

// Excel's first line naming the delimiter, `sep=;`, which is no row of the table.
const separatorLine = /^sep=([^"\r\n])(?:\r\n|\r|\n|$)/i;

const quote = (field: string) => `"${field.replaceAll('"', '""')}"`;

/** Rows as CSV (RFC 4180) a reader takes back as they are: a row of one empty field is `""`, and a first field a reader would drop (`sep=`, a byte order mark) is quoted. */
export const toCsv = (rows: string[][]): string => {
  const csv = rows
    .map((row) => (row.length === 1 && row[0] === '' ? '""' : row.map((field) => (/[",;\t\r\n]/.test(field) ? quote(field) : field)).join(',')))
    .join('\n');
  return csv.startsWith('\uFEFF') || separatorLine.test(csv) ? quote(rows[0][0]) + csv.slice(rows[0][0].length) : csv;
};

// A spreadsheet saves CSV with semicolons where a comma is the decimal mark.
const delimiterOf = (text: string) => {
  const counts = [0, 0, 0];
  let quoted = false;
  for (let index = 0; index < text.length && (quoted || (text[index] !== '\n' && text[index] !== '\r')); index++) {
    if (text[index] === '"') quoted = !quoted;
    else if (!quoted) {
      const found = delimiters.indexOf(text[index]);
      if (found >= 0) counts[found] += 1;
    }
  }
  return delimiters[counts.indexOf(Math.max(...counts))];
};

interface CsvLimits {
  /** Rows to read at most; the rest of the text is left unread. */
  maxRows?: number;
  /** Cells the padded grid may hold, rows times its widest row: past it the text is no table this reader builds. */
  maxCells?: number;
}

/** The rows of CSV or TSV text, short rows padded to the widest and blank lines skipped; undefined once the grid would pass `maxCells`, before it is built. */
export const fromCsv = (
  text: string,
  { maxRows = Number.POSITIVE_INFINITY, maxCells = Number.POSITIVE_INFINITY }: CsvLimits = {},
): string[][] | undefined => {
  const withoutBom = text.replace(/^\uFEFF/, '');
  const separator = separatorLine.exec(withoutBom);
  const source = separator ? withoutBom.slice(separator[0].length) : withoutBom;
  const delimiter = separator ? separator[1] : delimiterOf(source);
  const rows: string[][] = [];
  let width = 0;
  let row: string[] = [];
  let field = '';
  let quoted = false;
  let rowQuoted = false;
  let index = 0;

  // A row that holds anything counts, a quoted empty field too; past the budget nothing more is read
  const endRow = () => {
    row.push(field);
    field = '';
    if (row.length > 1 || row[0] !== '' || rowQuoted) {
      rows.push(row);
      width = Math.max(width, row.length);
    }
    row = [];
    rowQuoted = false;
    return rows.length * width <= maxCells;
  };

  while (index < source.length && rows.length < maxRows) {
    const char = source[index];
    if (quoted && char === '"' && source[index + 1] === '"') {
      field += '"';
      index += 2;
      continue;
    }
    if (quoted) {
      if (char === '"') quoted = false;
      else field += char;
    } else if (char === '"' && field === '') {
      quoted = true;
      rowQuoted = true;
    } else if (char === delimiter) {
      row.push(field);
      field = '';
      if (row.length > maxCells) return undefined;
    } else if (char === '\n' || char === '\r') {
      if (!endRow()) return undefined;
      if (char === '\r' && source[index + 1] === '\n') index += 1;
    } else field += char;
    index += 1;
  }
  if ((field || row.length || rowQuoted) && rows.length < maxRows && !endRow()) return undefined;
  return rows.map((cells) => [...cells, ...Array<string>(width - cells.length).fill('')]);
};
