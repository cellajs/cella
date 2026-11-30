/**
 * Codemod: the files an app fills carry `.app.` in their name.
 *
 * `rewrite` does three things. It moves a file still at its old path to the new one, where an upgrade left it behind. It
 * re-points every quoted path of a .ts, .tsx, .mts or .css file under the roots that resolves to an old path: a path
 * with its extension anywhere (a stylesheet's `@import`, a file read by path), one without only where a module is named
 * (imports, `import()`, `vi.mock`). And it drops the `pinned` and `ignored` entries of `cella/cella.config.ts` that a
 * name now covers. `inventory` lists all three without writing.
 *
 * Usage (from the repo root):
 *   pnpm exec tsx cella/alignments/<id>/app-file-names.ts inventory backend frontend shared cdc yjs cella/tests
 *   pnpm exec tsx cella/alignments/<id>/app-file-names.ts rewrite   backend frontend shared cdc yjs cella/tests
 */

import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { dirname, extname, join, posix, relative, resolve, sep } from 'node:path';

const SKIP_DIRS = new Set(['node_modules', 'dist', 'build', 'coverage', '.git', '.turbo', 'gen', 'drizzle', 'public', 'alignments']);
const SCANNED = new Set(['.ts', '.tsx', '.mts', '.css']);
const CONFIG = 'cella/cella.config.ts';

/** Old path to new path, both from the repo root; a file keeps its folder. */
const RENAMES: readonly [from: string, to: string][] = [
  ['backend/src/modules.ts', 'backend/src/modules.app.ts'],
  ['backend/src/app-env.ts', 'backend/src/env.app.ts'],
  ['backend/src/bundle-config.ts', 'backend/src/bundle-config.app.ts'],
  ['backend/src/core/app-gate-exceptions.ts', 'backend/src/core/gate-exceptions.app.ts'],
  ['backend/src/db/channel-tables.ts', 'backend/src/db/channel-tables.app.ts'],
  ['backend/src/db/product-tables.ts', 'backend/src/db/product-tables.app.ts'],
  ['backend/src/db/app-retention-steps.ts', 'backend/src/db/retention-steps.app.ts'],
  ['backend/src/db/app-secret-columns.ts', 'backend/src/db/secret-columns.app.ts'],
  ['backend/src/lib/app-health.ts', 'backend/src/lib/health.app.ts'],
  ['backend/src/mocks/app-product-mocks.ts', 'backend/src/mocks/product-mocks.app.ts'],
  ['backend/src/schemas/app-schemas.ts', 'backend/src/schemas/schemas.app.ts'],
  ['backend/src/modules/attachment/attachment-placement.ts', 'backend/src/modules/attachment/attachment-placement.app.ts'],
  ['backend/src/modules/notification/notification-seed-subjects.ts', 'backend/src/modules/notification/notification-seed-subjects.app.ts'],
  ['backend/src/modules/auth/flows/sso/role-from-claims.ts', 'backend/src/modules/auth/flows/sso/role-from-claims.app.ts'],
  ['backend/src/modules/auth/flows/lti/lti-context-channel.ts', 'backend/src/modules/auth/flows/lti/lti-context-channel.app.ts'],
  ['backend/src/modules/lti-platform/launch-context.ts', 'backend/src/modules/lti-platform/launch-context.app.ts'],
  ['backend/bench/seeds/attachment-home.ts', 'backend/bench/seeds/attachment-home.app.ts'],
  ['backend/scripts/seeds/showcase.json', 'backend/scripts/seeds/showcase.app.json'],
  ['shared/src/config-builder/app-workers.ts', 'shared/src/config-builder/workers.app.ts'],
  ['shared/json/text-blocks.json', 'shared/json/text-blocks.app.json'],
  ['frontend/src/routes-config.tsx', 'frontend/src/routes-config.app.tsx'],
  ['frontend/src/alert-config.tsx', 'frontend/src/alert-config.app.tsx'],
  ['frontend/src/entity-sync-queries.ts', 'frontend/src/entity-sync-queries.app.ts'],
  ['frontend/src/query/extra-local-user-stores.ts', 'frontend/src/query/local-user-stores.app.ts'],
  ['frontend/src/styling/gradients.css', 'frontend/src/styling/gradients.app.css'],
];

/** Import alias to the folder it stands for, most specific first. */
const ALIASES: readonly [alias: string, folder: string][] = [
  ['#json/', 'shared/json/'],
  ['#/', 'backend/src/'],
  ['~/', 'frontend/src/'],
  ['shared/', 'shared/src/'],
];

/** Generated output, which the CLI ignores by what it is. */
const isGenerated = (path: string) => path.split('/').includes('gen') || (path.split('/').at(-1) ?? '').includes('.gen.');
/** A file the app fills, which the CLI pins by its name. */
const isAppFile = (path: string) => (path.split('/').at(-1) ?? '').includes('.app.');
const withoutExtension = (path: string) => path.replace(/\.tsx?$/, '');
const lastSegment = (path: string) => path.slice(path.lastIndexOf('/') + 1);

/** Old path to the last segment a path that names it ends in afterwards: by its full name, and by its name as a module. */
const fileTargets = new Map(RENAMES.map(([from, to]) => [from, lastSegment(to)]));
const moduleTargets = new Map(RENAMES.map(([from, to]) => [withoutExtension(from), lastSegment(withoutExtension(to))]));

/** Whether the text before a quote opens a module path: `from`, `import`, `import(`, `require(` or a vitest mock call. */
const namesModule = (before: string) =>
  /(?:\bfrom|\bimport|\b(?:import|require|mock|doMock|unmock|doUnmock|importActual|importMock)\s*(?:<[^>]*>)?\()\s*$/.test(before);

/** The repo path a quoted string names when read as a module path from `file`, or null for a bare package name. */
function repoPath(file: string, quoted: string): string | null {
  if (quoted.startsWith('.')) return relative(process.cwd(), resolve(dirname(file), quoted)).split(sep).join('/');
  const alias = ALIASES.find(([prefix]) => quoted.startsWith(prefix));
  return alias ? posix.normalize(alias[1] + quoted.slice(alias[0].length)) : null;
}

/** One file's text with its paths to renamed files re-pointed, each recorded as `old -> new`. */
function repoint(file: string, source: string, changes: string[]): string {
  return source.replace(/(['"])([^'"\n]+)\1/g, (match, quote: string, quoted: string, offset: number) => {
    // A path that ends in a slash names a folder: `backend/src/modules/` is none of `modules.ts`
    const path = quoted.endsWith('/') ? null : repoPath(file, quoted);
    if (path === null) return match;
    // Without its extension a path names the file only as a module: the same string elsewhere can be a folder
    const segment = fileTargets.get(path) ?? (namesModule(source.slice(Math.max(0, offset - 120), offset)) ? moduleTargets.get(path) : undefined);
    if (!segment) return match;
    const next = quoted.slice(0, quoted.lastIndexOf('/') + 1) + segment;
    changes.push(`${quoted} -> ${next}`);
    return quote + next + quote;
  });
}

/** Recursively collect the scanned files under a root, skipping generated and vendored folders. */
function collect(root: string, out: string[]): void {
  // A default root an app deleted.
  if (!existsSync(root)) return;
  if (!statSync(root).isDirectory()) {
    out.push(root);
    return;
  }
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    const full = join(root, entry.name);
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) collect(full, out);
    } else if (SCANNED.has(extname(entry.name)) && !/\.(?:d|gen)\.tsx?$/.test(entry.name)) out.push(full);
  }
}

/** Why the CLI config no longer needs an entry, or null when it does. */
function covered(entry: string): string | null {
  const path = entry.replace(/^\.\//, '').replace(/\/+$/, '');
  if (RENAMES.some(([from]) => from === path)) return 'the file moved to an .app. name';
  if (isAppFile(path)) return 'the .app. name pins it';
  return isGenerated(path) ? 'generated output never merges' : null;
}

/**
 * The CLI config without the list entries a name covers, each recorded with its reason. An entry is a line that holds
 * one quoted path. A comment goes with its entries when every entry between it and the next comment, blank line or
 * closing bracket was dropped; one that heads no entry stays, as the app's own note.
 */
function trimConfig(source: string, changes: string[]): string {
  const kept: string[] = [];
  // The comment block the entries read so far stand under: where it starts in `kept`, and how its entries fared
  let block = { start: -1, dropped: 0, kept: 0 };
  const closeBlock = () => {
    if (block.start >= 0 && block.dropped > 0 && block.kept === 0) kept.length = block.start;
    block = { start: -1, dropped: 0, kept: 0 };
  };

  let previousWasComment = false;
  for (const line of source.split('\n')) {
    const isComment = /^\s*\/\//.test(line);
    const entry = line.match(/^\s*(['"`])([^'"`]+)\1,?\s*(?:\/\/.*)?$/)?.[2];
    const reason = entry === undefined ? null : covered(entry);
    if (isComment && !previousWasComment) {
      closeBlock();
      block.start = kept.length;
    } else if (!isComment && entry === undefined) closeBlock();
    previousWasComment = isComment;

    if (entry !== undefined && reason) {
      changes.push(`${entry}: ${reason}`);
      block.dropped++;
      continue;
    }
    if (entry !== undefined) block.kept++;
    kept.push(line);
  }
  return kept.join('\n');
}

const [mode = 'inventory', ...roots] = process.argv.slice(2);
if (!['inventory', 'rewrite'].includes(mode) || roots.length === 0) {
  console.error('Usage: app-file-names.ts <inventory|rewrite> <roots…>');
  process.exit(2);
}
const writes = mode === 'rewrite';

let moved = 0;
for (const [from, to] of RENAMES) {
  if (!existsSync(from)) continue;
  if (existsSync(to)) {
    console.log(`both exist, merge by hand and delete the old one: ${from} and ${to}`);
    continue;
  }
  moved++;
  console.log(`${writes ? 'moved' : 'move'}  ${from} -> ${to}`);
  if (!writes) continue;
  try {
    execFileSync('git', ['mv', from, to], { stdio: 'pipe' });
  } catch {
    // A file git does not track
    renameSync(from, to);
  }
}

const files: string[] = [];
for (const root of roots) collect(root, files);

let total = 0;
for (const file of files) {
  const source = readFileSync(file, 'utf8');
  const changes: string[] = [];
  const next = repoint(file, source, changes);
  if (changes.length === 0) continue;
  total += changes.length;
  for (const change of changes) console.log(`${writes ? 'rewrote' : 'rewrite'}  ${file}: ${change}`);
  if (writes) writeFileSync(file, next);
}

let dropped = 0;
if (existsSync(CONFIG)) {
  const source = readFileSync(CONFIG, 'utf8');
  const changes: string[] = [];
  const next = trimConfig(source, changes);
  dropped = changes.length;
  for (const change of changes) console.log(`${writes ? 'dropped' : 'drop'}  ${CONFIG}: ${change}`);
  if (writes && dropped > 0) writeFileSync(CONFIG, next);
}

const done = writes ? ['moved', 'rewritten', 'dropped'] : ['to move', 'to rewrite', 'to drop'];
console.log(`${moved} files ${done[0]}, ${total} paths ${done[1]} in ${files.length} files, ${dropped} config entries ${done[2]}`);
