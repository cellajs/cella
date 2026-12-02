import { rowGroups, tableSlots } from '~/modules/common/blocknote/helpers/table-layout';

// Zero-width characters an email pads its hidden lines with
const invisible = /[\u00ad\u200b-\u200f\u2060\ufeff]|\u034f/g;
const mediaTags = 'img, picture, video, audio, svg, canvas, iframe, object, embed';

const hasText = (node: Node | null) => !!node && /\S/.test((node.textContent ?? '').replace(invisible, ''));

const showsSomething = (element: Element) => hasText(element) || !!element.querySelector(mediaTags);

const cellsOf = (table: HTMLTableElement) => [...table.rows].flatMap((row) => [...row.cells]);

const captionsOf = (table: HTMLTableElement) => [...table.children].filter((child) => child instanceof HTMLTableCaptionElement);

// A cell's own elements: what a table nested in it holds is that table's
const ownElements = (cell: HTMLTableCellElement, selector: string) =>
  [...cell.querySelectorAll(selector)].filter((element) => element.closest('td, th') === cell);

const inOwnCell = (table: HTMLTableElement, element: Element) => element.closest('td, th')?.closest('table') === table;

// What a data cell holds at most is one paragraph of text
const holdsBlocks = (table: HTMLTableElement) => {
  const blocks = table.querySelectorAll(`h1, h2, h3, h4, h5, h6, ul, ol, blockquote, pre, hr, ${mediaTags}`);
  if ([...blocks].some((element) => inOwnCell(table, element))) return true;
  const paragraphs = new Map<Element, number>();
  for (const block of table.querySelectorAll('p, div')) {
    const cell = block.closest('td, th');
    if (!cell || !inOwnCell(table, block) || block.querySelector('p, div') || !hasText(block)) continue;
    const count = (paragraphs.get(cell) ?? 0) + 1;
    if (count > 1) return true;
    paragraphs.set(cell, count);
  }
  return false;
};

const oneColumn = (table: HTMLTableElement) =>
  [...table.rows].every((row) => row.cells.length <= 1) && !!tableSlots(table)?.slots.every((row) => row.length <= 1);

// A data table holds a small table among the cells of its row; a layout table gives a table a row of its own, or a table to each cell of a row
const tablesFillARow = (table: HTMLTableElement) =>
  [...table.rows].some((row) => row.cells.length > 0 && [...row.cells].every((cell) => ownElements(cell, 'table').length > 0));

/**
 * A table that lays a page out (an email, an old site): one marked as presentation, or one column wide holding blocks
 * (`holdsBlocks`); where it holds a table or lies in such a table, one column wide, holding blocks, or giving its tables
 * a row of their own.
 */
export const isLayoutTable = (table: HTMLTableElement, insideLayout = false) => {
  if (/^(presentation|none)$/i.test(table.getAttribute('role')?.trim() ?? '')) return true;
  const holdsTable = !!table.querySelector('table');
  if (!holdsTable && !insideLayout) return oneColumn(table) && holdsBlocks(table);
  return oneColumn(table) || (holdsTable && tablesFillARow(table)) || holdsBlocks(table);
};

const unwrap = (table: HTMLTableElement) => {
  const blocks: HTMLElement[] = [];
  for (const part of [...captionsOf(table), ...cellsOf(table)]) {
    // A cell that shows nothing holds an email's spacing
    if (!showsSomething(part)) continue;
    const block = table.ownerDocument.createElement('div');
    block.append(...part.childNodes);
    blocks.push(block);
  }
  table.replaceWith(...blocks);
};

const lineOf = (element: Element) => (element.textContent ?? '').replace(invisible, '').replace(/\s+/g, ' ').trim();

// A cell of the editor holds no table: one in a data table's cell becomes its captions and rows, a line each
const intoLines = (table: HTMLTableElement) => {
  const doc = table.ownerDocument;
  const lines = [
    ...captionsOf(table).map(lineOf),
    ...rowGroups(table)
      .flat()
      .map((row) => [...row.cells].map(lineOf).filter(Boolean).join(' ')),
  ].filter(Boolean);
  const parts: (Node | string)[] = lines.flatMap((line, index) => (index > 0 ? [doc.createElement('br'), line] : [line]));
  if (hasText(table.previousSibling)) parts.unshift(doc.createElement('br'));
  if (hasText(table.nextSibling)) parts.push(doc.createElement('br'));
  table.replaceWith(...parts);
};

const captionsAbove = (table: HTMLTableElement) => {
  const captions = captionsOf(table);
  for (const caption of captions) {
    // A `div` holds what a caption may: a paragraph of its own, a list
    const line = table.ownerDocument.createElement('div');
    line.append(...caption.childNodes);
    table.before(line);
    caption.remove();
  }
  return captions.length > 0;
};

const headerRow = (row: HTMLTableRowElement) => row.cells.length > 0 && [...row.cells].every((cell) => cell.tagName === 'TH');

// Past the layout's budget the cells go in as listed, without spans: spans that large are what the editor fills out cell by cell
const listedCells = (table: HTMLTableElement) => {
  const rows = [...table.rows];
  const width = rows.reduce((widest, row) => Math.max(widest, row.cells.length), 0);
  for (const row of rows) {
    for (const cell of row.cells) for (const name of ['colspan', 'rowspan', 'colwidth']) cell.removeAttribute(name);
    const tag = headerRow(row) ? 'th' : 'td';
    for (let missing = width - row.cells.length; missing > 0; missing -= 1) row.append(table.ownerDocument.createElement(tag));
  }
  return true;
};

// A span as it should read; false where it already does
const setSpan = (cell: HTMLTableCellElement, name: 'colspan' | 'rowspan', span: number) => {
  const value = cell.getAttribute(name);
  if (value === String(span) || (span === 1 && value === null)) return false;
  if (span === 1) cell.removeAttribute(name);
  else cell.setAttribute(name, String(span));
  // BlockNote reads a width per column the cell spans
  if (name === 'colspan') cell.removeAttribute('colwidth');
  return true;
};

const treeOrder = (table: HTMLTableElement) =>
  [...table.children].flatMap((child) =>
    child instanceof HTMLTableRowElement ? [child] : child instanceof HTMLTableSectionElement ? [...child.rows] : [],
  );

// Each cell a rectangle of the slots it covers, every slot covered once, a row group where CSS draws it; false where the table already is so
const repairTable = (table: HTMLTableElement) => {
  const layout = tableSlots(table);
  if (!layout) return listedCells(table);
  const { rows, slots } = layout;
  const width = slots[0]?.length ?? 0;
  const inRectangle = slots.map((row) => row.map(() => false));
  const placed = new Set<HTMLTableCellElement>();
  const order = rowGroups(table).flat();
  const markup = treeOrder(table);
  let changed = order.length !== rows.length || order.some((row, index) => markup[index] !== row);

  const rebuilt = rows.map((row, y) => {
    const cells: HTMLTableCellElement[] = [];
    const tag = headerRow(row) ? 'th' : 'td';
    for (let x = 0; x < width; x += 1) {
      if (inRectangle[y][x]) continue;
      const cell = slots[y][x];
      if (!cell || placed.has(cell)) {
        // A slot no cell covers, or one a cell covers past its rectangle, is drawn empty
        cells.push(table.ownerDocument.createElement(tag));
        changed = true;
        continue;
      }
      placed.add(cell);
      let columns = 1;
      while (x + columns < width && slots[y][x + columns] === cell) columns += 1;
      let spanned = 1;
      while (y + spanned < slots.length && slots[y + spanned].slice(x, x + columns).every((slot) => slot === cell)) spanned += 1;
      for (let dy = 0; dy < spanned; dy += 1) for (let dx = 0; dx < columns; dx += 1) inRectangle[y + dy][x + dx] = true;
      changed = setSpan(cell, 'colspan', columns) || changed;
      changed = setSpan(cell, 'rowspan', spanned) || changed;
      cells.push(cell);
    }
    return cells;
  });
  if (!changed) return false;

  for (const [y, row] of rows.entries()) row.replaceChildren(...rebuilt[y]);
  const kept = new Set(rows);
  for (const row of order) if (!kept.has(row)) row.remove();
  // ProseMirror reads rows in the order of the markup
  for (const group of rowGroups(table)) {
    const section = group[0]?.parentElement;
    if (section instanceof HTMLTableSectionElement) table.append(section);
    else table.append(...group);
  }
  return true;
};

/** Pasted HTML with each table written as a browser lays it out, for BlockNote to build what was shown, layout tables (`isLayoutTable`) as their cells' content; the same string where nothing needs it. */
export const repairTables = (html: string) => {
  if (!/<table[\s>]/i.test(html) || typeof DOMParser === 'undefined') return html;
  const { body } = new DOMParser().parseFromString(html, 'text/html');
  const layout = new Set<HTMLTableElement>();
  const inDataCells: HTMLTableElement[] = [];
  // Outer tables first: whether a table lays out the page depends on the table around it
  for (const table of body.querySelectorAll('table')) {
    const outer = table.parentElement?.closest('table');
    if (outer && !layout.has(outer)) inDataCells.push(table);
    else if (isLayoutTable(table, !!outer)) layout.add(table);
  }
  for (const table of inDataCells) if (table.isConnected) intoLines(table);
  for (const table of layout) unwrap(table);
  let changed = layout.size > 0 || inDataCells.length > 0;
  for (const table of body.querySelectorAll('table')) {
    changed = captionsAbove(table) || changed;
    changed = repairTable(table) || changed;
  }
  return changed ? body.innerHTML : html;
};
