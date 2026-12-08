/**
 * Codemod: the two exemption lists of `backend/src/db/product-tables.app.ts` become maps of table to reason.
 *
 * `rewrite` turns `appTenantTablesOutsideRls` and `appTablesWithoutTenant` from `string[]` into `Record<string, string>`:
 * each table becomes a key whose value is a `TODO` reason for a reviewer to replace, and a line comment above or beside
 * an entry stays above it. A list that holds anything but string literals and line comments, and any other line under
 * the roots that names either list outside the RLS migration, is reported for a hand edit. `inventory` lists all of it
 * without writing. A second run changes nothing.
 *
 * Usage (from the repo root):
 *   pnpm exec tsx cella/alignments/<id>/reason-per-exempt-table.ts inventory backend
 *   pnpm exec tsx cella/alignments/<id>/reason-per-exempt-table.ts rewrite   backend
 */

import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, extname, join } from 'node:path';

const APP_FILE = 'product-tables.app.ts';
/** The template's reader of both lists, which arrives already changed with the upgrade. */
const RLS_MIGRATION = '10-rls.migration.ts';
const SKIP_DIRS = new Set(['node_modules', 'dist', 'build', 'coverage', 'gen', 'drizzle', 'public', 'alignments', '.git']);
const SCANNED = new Set(['.ts', '.tsx', '.mts', '.mjs']);
const LISTS = ['appTenantTablesOutsideRls', 'appTablesWithoutTenant'] as const;
const TODO_REASON = "'TODO: why this table needs no tenant policy'";

const [mode = 'inventory', ...roots] = process.argv.slice(2);
if (!['inventory', 'rewrite'].includes(mode) || roots.length === 0) {
  console.error('Usage: reason-per-exempt-table.ts <inventory|rewrite> <roots…>');
  process.exit(2);
}
const writes = mode === 'rewrite';
const verb = (done: string, todo: string) => (writes ? done : todo);

/** Recursively collect the scanned files under a root, skipping generated and vendored folders. */
function collect(root: string, out: string[]): void {
  if (!existsSync(root)) return;
  if (!statSync(root).isDirectory()) {
    out.push(root);
    return;
  }
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    const full = join(root, entry.name);
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) collect(full, out);
    } else if (SCANNED.has(extname(entry.name))) out.push(full);
  }
}

interface Entry {
  table: string;
  comments: string[];
}

/** A list declared as an array: its name and type, and the array body. */
const declaration = (name: string) => new RegExp(`export const ${name}\\s*(?::[^=]+)?=\\s*\\[([\\s\\S]*?)\\]\\s*(?:as const\\s*)?;`);

/** The entries of an array body, or null when it holds more than string literals and line comments. */
function parseEntries(body: string): Entry[] | null {
  const entries: Entry[] = [];
  let pending: string[] = [];
  for (const raw of body.split('\n')) {
    const [code = '', ...comment] = raw.split('//');
    const tables = [...code.matchAll(/(['"`])([^'"`]+)\1/g)].map((match) => match[2] ?? '');
    if (code.replace(/(['"`])[^'"`]*\1/g, '').replace(/[\s,]/g, '') !== '') return null;
    const trailing = comment.length > 0 ? [`//${comment.join('//')}`.trim()] : [];
    if (tables.length === 0) {
      pending.push(...trailing);
      continue;
    }
    tables.forEach((table, index) => entries.push({ table, comments: index === 0 ? [...pending, ...trailing] : [] }));
    pending = [];
  }
  return entries;
}

const keyOf = (table: string) => (/^[A-Za-z_$][\w$]*$/.test(table) ? table : `'${table}'`);

/** The map declaration for the entries, each with the `TODO` reason. */
function renderMap(name: string, entries: Entry[]): string {
  if (entries.length === 0) return `export const ${name}: Record<string, string> = {};`;
  const lines = entries.flatMap(({ table, comments }) => [...comments.map((comment) => `  ${comment}`), `  ${keyOf(table)}: ${TODO_REASON},`]);
  return `export const ${name}: Record<string, string> = {\n${lines.join('\n')}\n};`;
}

/** The rewritten app file with the lists it converted, or null when a list needs a hand edit. */
function rewriteAppFile(file: string, source: string): { next: string; converted: string[] } | null {
  let next = source;
  const converted: string[] = [];
  for (const name of LISTS) {
    const match = declaration(name).exec(next);
    if (!match) continue;
    const entries = parseEntries(match[1] ?? '');
    if (!entries) {
      console.log(`by hand  ${file}: ${name} holds more than table names; give each table its reason as a key of a Record<string, string>`);
      return null;
    }
    next = next.slice(0, match.index) + renderMap(name, entries) + next.slice(match.index + match[0].length);
    converted.push(name);
  }
  return { next, converted };
}

const files: string[] = [];
for (const root of roots) collect(root, files);

let rewritten = 0;
let byHand = 0;
for (const file of files) {
  const source = readFileSync(file, 'utf8');
  if (basename(file) === APP_FILE) {
    const result = rewriteAppFile(file, source);
    if (result === null) byHand++;
    else if (result.converted.length > 0) {
      rewritten++;
      console.log(`${verb('rewrote', 'rewrite')}  ${file}: ${result.converted.join(', ')} -> Record<string, string>`);
      if (writes) writeFileSync(file, result.next);
    }
    continue;
  }
  if (basename(file) === RLS_MIGRATION) continue;
  source.split('\n').forEach((line, index) => {
    if (!new RegExp(`\\b(${LISTS.join('|')})\\b`).test(line)) return;
    byHand++;
    console.log(`by hand  ${file}:${index + 1}: ${line.trim()}`);
  });
}

console.log(`\n${rewritten} files to rewrite, ${byHand} lines by hand${writes ? '' : ' (inventory: nothing written)'}`);
