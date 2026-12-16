// review:unreviewed

import { rowGroups, tableSlots } from '~/modules/common/blocknote/helpers/table-layout';

// Zero-width characters an email pads its hidden lines with
const invisible = /[\u00ad\u200b-\u200f\u2060\ufeff]|\u034f/g;
const mediaTags = 'img, picture, video, audio, svg, canvas, iframe, object, embed';

const hasText = (node: Node | null) => !!node && /\S/.test((node.textContent ?? '').replace(invisible, ''));

const showsSomething = (element: Element) => hasText(element) || !!element.querySelector(mediaTags);

const cellsOf = (table: HTMLTableElement) => [...table.rows].flatMap((row) => [...row.cells]);

const captionsOf = (table: HTMLTableElement) => [...table.children].filter((child) => child instanceof HTMLTableCaptionElement);

// Skips elements inside a table nested in the cell
const ownElements = (cell: HTMLTableCellElement, selector: string) =>
  [...cell.querySelectorAll(selector)].filter((element) => element.closest('td, th') === cell);

const inOwnCell = (table: HTMLTableElement, element: Element) => element.closest('td, th')?.closest('table') === table;

// A data cell holds at most one paragraph of text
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

const hasOneColumn = (table: HTMLTableElement) =>
  [...table.rows].every((row) => row.cells.length <= 1) && !!tableSlots(table)?.slots.every((row) => row.length <= 1);

// A layout table puts a table in every cell of a row; a data table puts a small table among other cells
const tablesFillARow = (table: HTMLTableElement) =>
  [...table.rows].some((row) => row.cells.length > 0 && [...row.cells].every((cell) => ownElements(cell, 'table').length > 0));

/** True for a table that lays out a page, e.g. in an email or an old site. */
export const isLayoutTable = (table: HTMLTableElement, insideLayout = false) => {
  if (/^(presentation|none)$/i.test(table.getAttribute('role')?.trim() ?? '')) return true;
  const holdsTable = !!table.querySelector('table');
  if (!holdsTable && !insideLayout) return hasOneColumn(table) && holdsBlocks(table);
  return hasOneColumn(table) || (holdsTable && tablesFillARow(table)) || holdsBlocks(table);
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

// The editor's cells hold no table: a table nested in a data cell becomes a line per caption and row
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

const moveCaptionsAbove = (table: HTMLTableElement) => {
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

const isHeaderRow = (row: HTMLTableRowElement) => row.cells.length > 0 && [...row.cells].every((cell) => cell.tagName === 'TH');

// Past `maxSlots`, cells go in as listed without spans: the editor would fill spans that large cell by cell
const padRowsWithoutSpans = (table: HTMLTableElement) => {
  const rows = [...table.rows];
  const width = rows.reduce((widest, row) => Math.max(widest, row.cells.length), 0);
  for (const row of rows) {
    for (const cell of row.cells) for (const name of ['colspan', 'rowspan', 'colwidth']) cell.removeAttribute(name);
    const tag = isHeaderRow(row) ? 'th' : 'td';
    for (let missing = width - row.cells.length; missing > 0; missing -= 1) row.append(table.ownerDocument.createElement(tag));
  }
  return true;
};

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

// Makes each cell a rectangle of slots, covers every slot once and puts row groups where CSS draws them
const repairTable = (table: HTMLTableElement) => {
  const layout = tableSlots(table);
  if (!layout) return padRowsWithoutSpans(table);
  const { rows, slots } = layout;
  const width = slots[0]?.length ?? 0;
  const inRectangle = slots.map((row) => row.map(() => false));
  const placed = new Set<HTMLTableCellElement>();
  const order = rowGroups(table).flat();
  const markup = treeOrder(table);
  let changed = order.length !== rows.length || order.some((row, index) => markup[index] !== row);

  const rebuilt = rows.map((row, y) => {
    const cells: HTMLTableCellElement[] = [];
    const tag = isHeaderRow(row) ? 'th' : 'td';
    for (let x = 0; x < width; x += 1) {
      if (inRectangle[y][x]) continue;
      const cell = slots[y][x];
      if (!cell || placed.has(cell)) {
        // An empty cell fills a slot no cell covers, or a slot outside the rectangle of the cell covering it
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

/** Rewrites pasted tables as the browser lays them out, and unwraps layout tables into their cells' content. */
export const repairTables = (html: string) => {
  if (!/<table[\s>]/i.test(html)) return html;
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
    changed = moveCaptionsAbove(table) || changed;
    changed = repairTable(table) || changed;
  }
  return changed ? body.innerHTML : html;
};
