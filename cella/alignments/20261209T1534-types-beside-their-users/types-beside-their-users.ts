/**
 * Codemod: types that moved to the module their users live in, in named imports.
 *
 * `rewrite` takes each moved type out of a single-quoted `import { … } from '<old>'` or `import type { … } from '<old>'`
 * of a .ts or .tsx file and imports it from its new module: into an import of that module the file already has, or a new
 * `import type` in place of the old one. An import left with no names goes. A file that is the new module itself only
 * drops the import. `inventory` lists the same moves without writing. A relative import and an `export … from` stay:
 * the compiler names them.
 *
 * Usage (from the repo root):
 *   pnpm exec tsx cella/alignments/<id>/types-beside-their-users.ts inventory backend frontend
 *   pnpm exec tsx cella/alignments/<id>/types-beside-their-users.ts rewrite   backend frontend
 */

import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { extname, join, relative, sep } from 'node:path';

const SKIP_DIRS = new Set(['node_modules', 'dist', 'build', 'coverage', '.git', '.turbo', 'gen']);

/** The old module of each moved type, to its new module; both as the aliased path an import names. */
const MOVES: { names: string[]; from: string; to: string }[] = [
  { names: ['MembershipChannel'], from: '#/lib/module', to: '#/modules/memberships/helpers/membership-helpers' },
  {
    names: ['PlatformFetchOpts'],
    from: '#/modules/auth/flows/lti/helpers/platform-fetch',
    to: '#/modules/auth/flows/lti/helpers/platform-memberships',
  },
  { names: ['UserMenu', 'UserMenuItem'], from: '~/modules/me/types', to: '~/modules/navigation/types' },
  { names: ['UploadTokenQuery'], from: '~/modules/me/types', to: '~/modules/common/uploader/types' },
  { names: ['EntityRoute'], from: '~/modules/navigation/types', to: '~/utils/channel-route' },
  { names: ['InviteFieldProps'], from: '~/modules/user/invite-submit', to: '~/modules/user/invite-fields' },
  { names: ['BreakpointKey'], from: '~/modules/common/data-grid/types', to: '~/hooks/use-breakpoints' },
  { names: ['VisitorViews'], from: 'shared/permissions/visitor-views', to: 'shared' },
];

/** The folder each import alias stands for, from the repo root. */
const ALIASES: Record<string, string> = { '#/': 'backend/src/', '~/': 'frontend/src/' };

/** A named import of one module with its line break; `[^}]` spans the lines of a wrapped import. */
const IMPORT = /import\s+(type\s+)?\{([^}]*)\}\s*from\s*'([^']+)';?(\n?)/g;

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

/** True when `file` is the module an aliased path names. */
function isModule(file: string, path: string): boolean {
  const alias = Object.keys(ALIASES).find((prefix) => path.startsWith(prefix));
  if (!alias) return false;
  const own = relative(process.cwd(), file).split(sep).join('/').replace(/\.tsx?$/, '');
  return own === ALIASES[alias] + path.slice(alias.length);
}

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');

const nameOf = (specifier: string) => specifier.replace(/^type\s+/, '').split(/\s+as\s+/)[0].trim();

/** One file's text with its moved types imported from their new modules, each move recorded as `name: old -> new`. */
function rewrite(file: string, source: string, changes: string[]): string {
  // Specifiers each new module still has to receive, keyed by its path.
  const pending = new Map<string, string[]>();
  let next = source.replace(IMPORT, (statement, typeOnly: string | undefined, list: string, path: string, eol: string) => {
    const moves = MOVES.filter((move) => move.from === path);
    if (moves.length === 0) return statement;
    const specifiers = list.split(',').map((specifier) => specifier.trim()).filter(Boolean);
    const kept: string[] = [];
    const added: string[] = [];
    for (const specifier of specifiers) {
      const move = moves.find(({ names }) => names.includes(nameOf(specifier)));
      if (!move) {
        kept.push(specifier);
        continue;
      }
      changes.push(`${nameOf(specifier)}: ${path} -> ${move.to}`);
      if (isModule(file, move.to)) continue;
      const bare = specifier.replace(/^type\s+/, '');
      pending.set(move.to, [...(pending.get(move.to) ?? []), bare]);
      added.push(move.to);
    }
    if (kept.length === specifiers.length) return statement;
    const rest = kept.length ? `import ${typeOnly ?? ''}{ ${kept.join(', ')} } from '${path}';${eol}` : '';
    // A placeholder line per new module, filled below unless the file already imports that module.
    return rest + [...new Set(added)].map((to) => `/*@move:${to}*/${eol}`).join('');
  });
  for (const [to, names] of pending) {
    const mark = `/*@move:${to}*/`;
    let merged = false;
    next = next.replace(IMPORT, (statement, typeOnly: string | undefined, list: string, path: string, eol: string) => {
      if (merged || path !== to) return statement;
      merged = true;
      const extra = typeOnly ? names : names.map((name) => `type ${name}`);
      const current = list.split(',').map((specifier) => specifier.trim()).filter(Boolean);
      return `import ${typeOnly ?? ''}{ ${[...current, ...extra].join(', ')} } from '${to}';${eol}`;
    });
    if (!merged) next = next.replace(mark, `import type { ${names.join(', ')} } from '${to}';`);
    // Two old imports that both moved names to `to` leave a second placeholder.
    next = next.replace(new RegExp(`${escape(mark)}\\n?`, 'g'), '');
  }
  return next;
}

const [mode = 'inventory', ...roots] = process.argv.slice(2);
if (!['inventory', 'rewrite'].includes(mode) || roots.length === 0) {
  console.error('Usage: types-beside-their-users.ts <inventory|rewrite> <roots…>');
  process.exit(2);
}

const files: string[] = [];
for (const root of roots) collect(root, files);

let total = 0;
for (const file of files) {
  const source = readFileSync(file, 'utf8');
  const changes: string[] = [];
  const next = rewrite(file, source, changes);
  if (changes.length === 0) continue;
  total += changes.length;
  for (const change of changes) console.log(`${mode === 'rewrite' ? 'rewrote' : 'rewrite'}  ${file}: ${change}`);
  if (mode === 'rewrite') writeFileSync(file, next);
}
console.log(`${total} import${total === 1 ? '' : 's'} ${mode === 'rewrite' ? 'rewritten' : 'to rewrite'} in ${files.length} files`);
