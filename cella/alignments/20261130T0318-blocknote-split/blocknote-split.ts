/**
 * Codemod: the Yjs and description files of `common/blocknote/` in their own folders, in import paths.
 *
 * `rewrite` maps every quoted `~/modules/common/blocknote/<file>` path of a .ts or .tsx file (imports, `import()`,
 * `typeof import()`, `vi.mock`) that names a moved file onto `~/modules/common/yjs/` or `~/modules/common/description/`.
 * `inventory` lists those rewrites without writing. A path of a file that stays with the editor passes unchanged.
 *
 * Usage (from the repo root):
 *   pnpm exec tsx cella/alignments/<id>/blocknote-split.ts inventory frontend/src
 *   pnpm exec tsx cella/alignments/<id>/blocknote-split.ts rewrite   frontend/src
 */

import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { extname, join } from 'node:path';

const SKIP_DIRS = new Set(['node_modules', 'dist', 'build', 'coverage', '.git', '.turbo', 'gen']);

const OLD = '~/modules/common/blocknote/';

/** A moved file's path under `OLD`, without extension, to its new full path. */
const MOVES: Record<string, string> = {
  'yjs-store': '~/modules/common/yjs/yjs-store',
  'yjs-connections': '~/modules/common/yjs/yjs-connections',
  'yjs-http': '~/modules/common/yjs/yjs-http',
  'yjs-tab-channel': '~/modules/common/yjs/yjs-tab-channel',
  'ydoc-label': '~/modules/common/yjs/ydoc-label',
  'storage-warning': '~/modules/common/yjs/storage-warning',
  'unsaveable-notices': '~/modules/common/yjs/unsaveable-notices',
  'parked-notices-on-boot': '~/modules/common/yjs/parked-notices-on-boot',
  query: '~/modules/common/yjs/query',
  'hooks/use-yjs-token': '~/modules/common/yjs/use-yjs-token',
  'collaborative-blocknote': '~/modules/common/description/collaborative-blocknote',
  'lazy-collaborative-blocknote': '~/modules/common/description/lazy-collaborative-blocknote',
  'use-in-place-description': '~/modules/common/description/use-in-place-description',
  'description-layers': '~/modules/common/description/description-layers',
  'description-updater': '~/modules/common/description/description-updater',
  'description-derivation': '~/modules/common/description/description-derivation',
  'yjs-owned-fields': '~/modules/common/description/yjs-owned-fields',
};

/** A single-quoted path under `OLD`, anchored on the prefix so an apostrophe in a comment never pairs with a quote. */
const QUOTED = /'(~\/modules\/common\/blocknote\/[^']+)'/g;

/** Recursively collect .ts and .tsx files under a root, skipping generated and vendored folders. */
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
    } else if (['.ts', '.tsx'].includes(extname(entry.name)) && !/\.(?:d|gen)\.tsx?$/.test(entry.name)) out.push(full);
  }
}

/** One file's text with its moved paths rewritten, each recorded as `old -> new`. */
function rewrite(source: string, changes: string[]): string {
  return source.replace(QUOTED, (match, path: string) => {
    // The whole remainder is the key, so `query` never catches a longer file name.
    const next = MOVES[path.slice(OLD.length).replace(/\.tsx?$/, '')];
    if (!next) return match;
    changes.push(`${path} -> ${next}`);
    return `'${next}'`;
  });
}

const [mode = 'inventory', ...roots] = process.argv.slice(2);
if (!['inventory', 'rewrite'].includes(mode) || roots.length === 0) {
  console.error('Usage: blocknote-split.ts <inventory|rewrite> <roots…>');
  process.exit(2);
}

const files: string[] = [];
for (const root of roots) collect(root, files);

let total = 0;
for (const file of files) {
  const source = readFileSync(file, 'utf8');
  const changes: string[] = [];
  const next = rewrite(source, changes);
  if (changes.length === 0) continue;
  total += changes.length;
  for (const change of changes) console.log(`${mode === 'rewrite' ? 'rewrote' : 'rewrite'}  ${file}: ${change}`);
  if (mode === 'rewrite') writeFileSync(file, next);
}
console.log(`${total} import${total === 1 ? '' : 's'} ${mode === 'rewrite' ? 'rewritten' : 'to rewrite'} in ${files.length} files`);
