/**
 * Codemod: the two app grant lists of `backend/src/db/product-tables.app.ts` become one map, `appRuntimeGrants`.
 *
 * `rewrite` replaces `appFullCrudTables` and `appReadOnlyTables`, with the comment above each, by `appRuntimeGrants`: a
 * table of the first list gets SELECT, INSERT, UPDATE and DELETE, one of the second SELECT, and a line comment above or
 * beside an entry moves along. It adds `RuntimePrivilege` to the type import from `#/tables`. A list that holds anything
 * but string literals and line comments, and any other line under the roots that names either list, is reported for a
 * hand edit. `inventory` lists all of it without writing. A second run changes nothing.
 *
 * Usage (from the repo root):
 *   pnpm exec tsx cella/alignments/<id>/runtime-grant-map.ts inventory backend
 *   pnpm exec tsx cella/alignments/<id>/runtime-grant-map.ts rewrite   backend
 */

import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, extname, join } from 'node:path';

const APP_FILE = 'product-tables.app.ts';
const SKIP_DIRS = new Set(['node_modules', 'dist', 'build', 'coverage', 'gen', 'drizzle', 'public', 'alignments', '.git']);
const SCANNED = new Set(['.ts', '.tsx', '.mts', '.mjs']);
const LISTS = { appFullCrudTables: ['SELECT', 'INSERT', 'UPDATE', 'DELETE'], appReadOnlyTables: ['SELECT'] } as const;
type ListName = keyof typeof LISTS;

const [mode = 'inventory', ...roots] = process.argv.slice(2);
if (!['inventory', 'rewrite'].includes(mode) || roots.length === 0) {
  console.error('Usage: runtime-grant-map.ts <inventory|rewrite> <roots…>');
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

/** A list declaration with the JSDoc above it, and the array body. */
const declaration = (name: ListName) =>
  new RegExp(`(?:/\\*\\*(?:(?!\\*/)[\\s\\S])*\\*/\\s*)?export const ${name}\\s*(?::[^=]+)?=\\s*\\[([\\s\\S]*?)\\]\\s*(?:as const\\s*)?;[ \\t]*\\n?`);

/** The entries of an array body, or null when it holds more than string literals and line comments. */
function parseEntries(body: string): Entry[] | null {
  const entries: Entry[] = [];
  let pending: string[] = [];
  for (const raw of body.split('\n')) {
    const [code, ...comment] = raw.split('//');
    const tables = [...code.matchAll(/(['"`])([^'"`]+)\1/g)].map((match) => match[2]);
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

/** The `appRuntimeGrants` declaration for the merged entries, a table of both lists with every privilege. */
function renderMap(entries: { table: string; privileges: readonly string[]; comments: string[] }[]): string {
  const doc = `/**
 * Privileges runtime_role holds on each app table outside RLS, merged over the template's map in the RLS migration: a
 * table no map names gets none, and the release verify refuses a privilege beyond it. Name only what runtime code uses.
 */`;
  if (entries.length === 0) return `${doc}\nexport const appRuntimeGrants: Record<string, RuntimePrivilege[]> = {};\n`;
  const lines = entries.flatMap(({ table, privileges, comments }) => [
    ...comments.map((comment) => `  ${comment}`),
    `  ${keyOf(table)}: [${privileges.map((privilege) => `'${privilege}'`).join(', ')}],`,
  ]);
  return `${doc}\nexport const appRuntimeGrants: Record<string, RuntimePrivilege[]> = {\n${lines.join('\n')}\n};\n`;
}

/** The type import from `#/tables` with `RuntimePrivilege` in it, or a new one after the last import. */
function withTypeImport(source: string): string {
  if (/\bRuntimePrivilege\b/.test(source.replace(/export const appRuntimeGrants[^=]*=/, ''))) return source;
  const typeImport = /import type \{([^}]*)\} from '#\/tables';/;
  if (typeImport.test(source)) {
    return source.replace(typeImport, (_match, names: string) => {
      const list = [...names.split(',').map((name) => name.trim()).filter(Boolean), 'RuntimePrivilege'].sort();
      return `import type { ${list.join(', ')} } from '#/tables';`;
    });
  }
  const imports = [...source.matchAll(/^import [^;]+;\n/gm)];
  const at = imports.length > 0 ? (imports.at(-1)?.index ?? 0) + (imports.at(-1)?.[0].length ?? 0) : 0;
  return `${source.slice(0, at)}import type { RuntimePrivilege } from '#/tables';\n${source.slice(at)}`;
}

/** The rewritten app file, or null when a list needs a hand edit. */
function rewriteAppFile(file: string, source: string): string | null {
  const merged = new Map<string, { table: string; privileges: readonly string[]; comments: string[] }>();
  let next = source;
  let firstAt = -1;
  for (const name of Object.keys(LISTS) as ListName[]) {
    const match = declaration(name).exec(next);
    if (!match) continue;
    const entries = parseEntries(match[1]);
    if (!entries) {
      console.log(`by hand  ${file}: ${name} holds more than table names; move each table into appRuntimeGrants`);
      return null;
    }
    for (const { table, comments } of entries) {
      const known = merged.get(table);
      // A table of both lists keeps every privilege.
      if (known) Object.assign(known, { privileges: LISTS.appFullCrudTables, comments: [...known.comments, ...comments] });
      else merged.set(table, { table, privileges: LISTS[name], comments });
    }
    if (firstAt === -1) firstAt = match.index;
    next = next.slice(0, match.index) + next.slice(match.index + match[0].length);
    if (firstAt > match.index) firstAt = match.index;
  }
  if (firstAt === -1) return source;
  const map = renderMap([...merged.values()]);
  return withTypeImport(`${next.slice(0, firstAt)}${map}${next.slice(firstAt).replace(/^\n(?=\n)/, '')}`);
}

const files: string[] = [];
for (const root of roots) collect(root, files);

let rewritten = 0;
let byHand = 0;
for (const file of files) {
  const source = readFileSync(file, 'utf8');
  let next = source;
  if (basename(file) === APP_FILE && /export const (appFullCrudTables|appReadOnlyTables)\b/.test(source)) {
    const result = rewriteAppFile(file, source);
    if (result === null) byHand++;
    else if (result !== source) {
      rewritten++;
      next = result;
      console.log(`${verb('rewrote', 'rewrite')}  ${file}: appFullCrudTables, appReadOnlyTables -> appRuntimeGrants`);
      if (writes) writeFileSync(file, result);
    }
  }
  next.split('\n').forEach((line, index) => {
    if (!/\b(appFullCrudTables|appReadOnlyTables|fullCrudTables|readOnlyTables)\b/.test(line)) return;
    byHand++;
    console.log(`by hand  ${file}:${index + 1}: ${line.trim()}`);
  });
}

console.log(`\n${rewritten} files to rewrite, ${byHand} lines by hand${writes ? '' : ' (inventory: nothing written)'}`);
