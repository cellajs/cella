// review:reviewed by:flipvanhaaren (2026-12-16, 4911aa44)

/**
 * Codemod: the data grid's types lose their summary row parameter, the second type argument.
 *
 * `rewrite` removes the second type argument from a use of a grid type (`GRID_TYPES`) that passes more arguments than
 * the type takes: `Column<Row, unknown>` becomes `Column<Row>`, `DataGridProps<Row, unknown, string>` becomes
 * `DataGridProps<Row, string>`. It reads only files in a `data-grid` folder or with an import from a `data-grid` or
 * `data-table` path. `inventory` lists the same without writing. A second run changes nothing.
 *
 * Usage (from the repo root):
 *   pnpm exec tsx cella/alignments/<id>/drop-summary-row-parameter.ts inventory frontend/src
 *   pnpm exec tsx cella/alignments/<id>/drop-summary-row-parameter.ts rewrite   frontend/src
 */

import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import { parseArgs } from 'node:util';

const SKIP_DIRS = new Set(['node_modules', 'dist', 'build', 'coverage', 'gen', 'drizzle', 'public', 'alignments', '.git', '.claude', '.scratch', '.todos']);
const SCANNED = new Set(['.ts', '.tsx', '.mts']);

/** Each grid type and the number of type arguments it takes without the summary row. */
const GRID_TYPES: Record<string, number> = {
  CalculatedColumn: 1,
  CellMouseArgs: 1,
  CellMouseEventHandler: 1,
  CellRendererProps: 1,
  Column: 1,
  ColumnOrColumnGroup: 1,
  MergedSlot: 1,
  MergedSlots: 1,
  RenderCellProps: 1,
  RenderEditCellProps: 1,
  RenderHeaderCellProps: 1,
  Renderers: 1,
  RenderRowProps: 1,
  RowsChangeData: 1,
  DataGrid: 2,
  DataGridProps: 2,
};

const uses = new RegExp(`(?<![\\w$.])(${Object.keys(GRID_TYPES).join('|')})<`, 'g');
const importsGrid = /from\s+['"][^'"]*data-(grid|table)/;

/**
 * The top-level commas of the type argument list that opens at `open`, and the index of its closing `>`.
 * Returns null when the `<` opens no type argument list.
 */
function scanArguments(text: string, open: number): { commas: number[]; close: number } | null {
  const commas: number[] = [];
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    const char = text[i];
    if (char === "'" || char === '"' || char === '`') {
      i++;
      while (i < text.length && text[i] !== char) i += text[i] === '\\' ? 2 : 1;
    } else if ('<([{'.includes(char)) depth++;
    else if (char === '>' && text[i - 1] === '=') continue;
    else if ('>)]}'.includes(char)) {
      depth--;
      if (depth === 0) return char === '>' ? { commas, close: i } : null;
    } else if (char === ',' && depth === 1) commas.push(i);
    else if (char === ';' && depth === 1) return null;
  }
  return null;
}

/** The text without the second type argument of each grid type use that passes one too many, and the names found. */
function dropSummaryRow(text: string): { text: string; found: string[] } {
  const found: string[] = [];
  const removals: [number, number][] = [];

  for (const match of text.matchAll(uses)) {
    const open = match.index + match[0].length - 1;
    const last = removals.at(-1);
    if (last && open < last[1]) continue;

    const list = scanArguments(text, open);
    if (!list) continue;
    // A trailing comma separates no argument.
    const commas = text.slice(list.commas.at(-1) ?? list.close, list.close).trim() === ',' ? list.commas.slice(0, -1) : list.commas;
    if (commas.length + 1 <= GRID_TYPES[match[1]]) continue;

    found.push(match[1]);
    removals.push([commas[0], commas[1] ?? list.close]);
  }

  let next = text;
  for (const [start, end] of removals.reverse()) next = next.slice(0, start) + next.slice(end);
  return { text: next, found };
}

function* filesUnder(path: string): Generator<string> {
  if (statSync(path).isFile()) {
    yield path;
    return;
  }
  for (const entry of readdirSync(path, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) yield* filesUnder(join(path, entry.name));
    } else if (SCANNED.has(extname(entry.name))) {
      yield join(path, entry.name);
    }
  }
}

const { positionals } = parseArgs({ allowPositionals: true });
const [mode = 'inventory', ...roots] = positionals;
if (mode !== 'inventory' && mode !== 'rewrite') throw new Error(`Unknown mode "${mode}": use inventory or rewrite`);

let changed = 0;
for (const root of roots.filter(existsSync)) {
  for (const file of filesUnder(root)) {
    const before = readFileSync(file, 'utf8');
    if (!file.includes('data-grid') && !importsGrid.test(before)) continue;
    const { text, found } = dropSummaryRow(before);
    if (text === before) continue;
    changed++;
    console.info(`${file}: ${[...new Set(found)].join(', ')}`);
    if (mode === 'rewrite') writeFileSync(file, text);
  }
}
console.info(`${mode}: ${changed} files`);
