// review status:unreviewed

// Slots a layout visits at most: spans of hundreds of columns over thousands of rows would take the paste minutes.
const maxSlots = 1_000_000;

/** Row groups as CSS draws them: the first head, the rest in markup order (loose rows too), the first foot. */
export const rowGroups = (table: HTMLTableElement) => {
  let head: HTMLTableRowElement[] | undefined;
  let foot: HTMLTableRowElement[] | undefined;
  const groups: HTMLTableRowElement[][] = [];
  let outside: HTMLTableRowElement[] | undefined;
  for (const child of table.children) {
    if (child instanceof HTMLTableRowElement) {
      if (!outside) {
        outside = [];
        groups.push(outside);
      }
      outside.push(child);
      continue;
    }
    if (!(child instanceof HTMLTableSectionElement)) continue;
    outside = undefined;
    const rows = [...child.rows];
    if (child.tagName === 'THEAD' && !head) head = rows;
    else if (child.tagName === 'TFOOT' && !foot) foot = rows;
    else groups.push(rows);
  }
  return [...(head ? [head] : []), ...groups, ...(foot ? [foot] : [])];
};

/** The cell covering each slot in a browser's layout of the table; undefined past `maxSlots`. */
export const tableSlots = (table: HTMLTableElement) => {
  // A row span stops at the end of its row group, and `0` reaches it
  const rows: HTMLTableRowElement[] = [];
  const groupEnds: number[] = [];
  for (const group of rowGroups(table)) {
    const end = rows.length + group.length;
    for (const row of group) {
      rows.push(row);
      groupEnds.push(end);
    }
  }

  const owners: (HTMLTableCellElement | undefined)[][] = rows.map(() => []);
  const startRows = new Set<number>();
  const startColumns = new Set<number>();
  let visited = 0;
  for (const [y, row] of rows.entries()) {
    let x = 0;
    for (const cell of row.cells) {
      while (owners[y][x] !== undefined) {
        x += 1;
        visited += 1;
      }
      // `colSpan` and `rowSpan` read the attributes as a browser does: whole numbers, clamped to what HTML allows
      const bottom = cell.rowSpan === 0 ? groupEnds[y] : Math.min(groupEnds[y], y + cell.rowSpan);
      visited += (bottom - y) * cell.colSpan;
      if (visited > maxSlots) return undefined;
      for (let covered = y; covered < bottom; covered += 1)
        for (let column = x; column < x + cell.colSpan; column += 1) owners[covered][column] ??= cell;
      startRows.add(y);
      startColumns.add(x);
      x += cell.colSpan;
    }
  }

  // A row or column no cell starts in is drawn as nothing
  const keptRows = [...startRows].sort((a, b) => a - b);
  const keptColumns = [...startColumns].sort((a, b) => a - b);
  return { rows: keptRows.map((y) => rows[y]), slots: keptRows.map((y) => keptColumns.map((x) => owners[y][x])) };
};

/** Each cell at the slot a browser starts it in, undefined elsewhere; undefined past `maxSlots`. */
export const tableLayout = (table: HTMLTableElement): (HTMLTableCellElement | undefined)[][] | undefined => {
  // A cell starts at the first slot it covers, read row by row
  const started = new Set<HTMLTableCellElement>();
  return tableSlots(table)?.slots.map((row) =>
    row.map((cell) => {
      if (!cell || started.has(cell)) return undefined;
      started.add(cell);
      return cell;
    }),
  );
};
