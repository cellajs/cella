/**
 * Codemod: an app's locale files are `common.app.json` and `error.app.json`, merged into the `c` and `error` namespaces.
 *
 * `rewrite` moves `app.json` and `appError.json` of every language folder in `shared/locales` to their new names, where
 * an upgrade left them behind, and over a stub the template shipped there. It re-points every quoted path to one of
 * them in a .ts, .tsx, .mts or .mjs file under the roots, and renames the `app` and `appError` keys of a
 * `toRuntimeNamespaces({...})` call, which no typecheck flags: under its old key a file is a namespace nobody reads. An
 * `appError:` key prefix becomes `error:`, and `'appError'` in a one-line namespace list becomes `'error'`; any other
 * `'appError'` (a test's resource bundle) is reported for a hand edit. It drops the entries of `cella/cella.config.ts`
 * that name the old paths, and warns where the two files look swapped. `inventory` lists all of it without writing.
 *
 * Usage (from the repo root):
 *   pnpm exec tsx cella/alignments/<id>/locale-app-files.ts inventory backend frontend shared cdc yjs cella/tests
 *   pnpm exec tsx cella/alignments/<id>/locale-app-files.ts rewrite   backend frontend shared cdc yjs cella/tests
 */

import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { extname, join } from 'node:path';

const LOCALES = 'shared/locales';
const CONFIG = 'cella/cella.config.ts';
const SKIP_DIRS = new Set(['node_modules', 'dist', 'build', 'coverage', '.git', '.turbo', 'gen', 'drizzle', 'public', 'alignments']);
const SCANNED = new Set(['.ts', '.tsx', '.mts', '.mjs']);

/** Old file name to new, in each language folder, and the `toRuntimeNamespaces` key of each. */
const RENAMES = { 'app.json': 'common.app.json', 'appError.json': 'error.app.json' } as const;
const KEYS = { app: "'common.app'", appError: "'error.app'" } as const;

const [mode = 'inventory', ...roots] = process.argv.slice(2);
if (!['inventory', 'rewrite'].includes(mode) || roots.length === 0) {
  console.error('Usage: locale-app-files.ts <inventory|rewrite> <roots…>');
  process.exit(2);
}
const writes = mode === 'rewrite';
const verb = (done: string, todo: string) => (writes ? done : todo);

const readKeys = (path: string): string[] => (existsSync(path) ? Object.keys(JSON.parse(readFileSync(path, 'utf8'))) : []);
const gitMove = (from: string, to: string) => {
  try {
    execFileSync('git', ['mv', '-f', from, to], { stdio: 'pipe' });
  } catch {
    // A file git does not track
    renameSync(from, to);
  }
};

const languages = existsSync(LOCALES)
  ? readdirSync(LOCALES, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
  : [];

let moved = 0;
for (const language of languages) {
  for (const [from, to] of Object.entries(RENAMES)) {
    const [oldPath, newPath] = [join(LOCALES, language, from), join(LOCALES, language, to)];
    if (!existsSync(oldPath)) continue;
    // The template's stub at the new name holds nothing to keep
    if (existsSync(newPath) && readKeys(newPath).length > 0) {
      console.log(`both hold texts, merge ${oldPath} into ${newPath} by hand and delete it`);
      continue;
    }
    moved++;
    console.log(`${verb('moved', 'move')}  ${oldPath} -> ${newPath}`);
    if (!writes) continue;
    gitMove(oldPath, newPath);
  }
}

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
    } else if (SCANNED.has(extname(entry.name)) && !/\.(?:d|gen)\.tsx?$/.test(entry.name)) out.push(full);
  }
}

/** One file's text with its locale paths and `toRuntimeNamespaces` keys renamed, each recorded as `old -> new`. */
function rewriteSource(source: string, changes: string[]): string {
  const paths = source.replace(/(['"])([^'"\n]*\/locales\/[^/'"\n]+\/)(app|appError)\.json\1/g, (_match, quote: string, folder: string, name: 'app' | 'appError') => {
    const next = `${folder}${RENAMES[`${name}.json`]}`;
    changes.push(`${folder}${name}.json -> ${next}`);
    return quote + next + quote;
  });
  const keys = paths.replace(/toRuntimeNamespaces\(\{[^}]*\}/g, (call) =>
    call.replace(/([{,]\s*)(app|appError)(\s*:)/g, (_match, before: string, key: 'app' | 'appError', colon: string) => {
      changes.push(`toRuntimeNamespaces key ${key} -> ${KEYS[key]}`);
      return before + KEYS[key] + colon;
    }),
  );
  const prefixes = keys.replace(/(['"`])appError:/g, (_match, quote: string) => {
    changes.push('appError: -> error:');
    return `${quote}error:`;
  });
  // A namespace list (`useTranslation`, `ns`) names `error` once
  return prefixes.replace(/\[[^\[\]\n]*(['"])appError\1[^\[\]\n]*\]/g, (list) => {
    const items = list.slice(1, -1).split(',').map((item) => item.trim()).filter(Boolean);
    const renamed = [...new Set(items.map((item) => item.replace(/^(['"])appError\1$/, "'error'").replace(/^"error"$/, "'error'")))];
    changes.push(`${list} -> [${renamed.join(', ')}]`);
    return `[${renamed.join(', ')}]`;
  });
}

const files: string[] = [];
for (const root of roots) collect(root, files);

let total = 0;
for (const file of files) {
  const source = readFileSync(file, 'utf8');
  const changes: string[] = [];
  const next = rewriteSource(source, changes);
  next.split('\n').forEach((line, index) => {
    if (/(['"`])appError\1/.test(line)) console.log(`by hand  ${file}:${index + 1}: ${line.trim()}`);
  });
  if (changes.length === 0) continue;
  total += changes.length;
  for (const change of changes) console.log(`${verb('rewrote', 'rewrite')}  ${file}: ${change}`);
  if (writes) writeFileSync(file, next);
}

let dropped = 0;
if (existsSync(CONFIG)) {
  const lines = readFileSync(CONFIG, 'utf8').split('\n');
  const kept = lines.filter((line) => !/^\s*(['"`])shared\/locales\/[^/'"`]+\/(?:app|appError)\.json\1,?\s*(?:\/\/.*)?$/.test(line));
  dropped = lines.length - kept.length;
  if (dropped > 0) {
    console.log(`${verb('dropped', 'drop')}  ${dropped} entries of ${CONFIG}: an .app. name pins the file`);
    if (writes) writeFileSync(CONFIG, kept.join('\n'));
  }
}

// An app file shares keys with the template file it overrides; one that shares more with the other one looks swapped
const common = new Set(readKeys(join(LOCALES, 'en', 'common.json')));
const error = new Set(readKeys(join(LOCALES, 'en', 'error.json')));
for (const language of languages) {
  for (const [from, to] of Object.entries(RENAMES)) {
    const path = [join(LOCALES, language, to), join(LOCALES, language, from)].find((candidate) => readKeys(candidate).length > 0);
    if (!path) continue;
    const [own, other] = to === 'common.app.json' ? [common, error] : [error, common];
    const keys = readKeys(path);
    const [matching, crossed] = [keys.filter((key) => own.has(key)).length, keys.filter((key) => other.has(key) && !own.has(key)).length];
    if (crossed > matching) console.log(`check by hand  ${path}: ${crossed} keys of the other template file, ${matching} of its own`);
  }
}

console.log(`\n${moved} files to move, ${total} paths and keys to rewrite, ${dropped} config entries to drop${writes ? '' : ' (inventory: nothing written)'}`);
