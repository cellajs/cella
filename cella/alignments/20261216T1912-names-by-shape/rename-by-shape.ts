// review:unreviewed

/**
 * Codemod: names say their shape and their unit, as the "Names by shape" rule in `cella/AGENTS.md` asks.
 *
 * `rewrite` renames:
 * - each name in `words`, as a whole word wherever it stands;
 * - a key of `keysByBlock` only where its config block owns it: a key of that block in an object literal, a read on
 *   the block (`appConfig.uploads.maxFileSize`) or a destructuring of it, which keeps the local name;
 * - the options of a `new TTLCache(...)` call in `ttlCacheOptions`, in a file that imports it from `lib/ttl-cache`;
 * - each export in `exportsByName`, in a file that names one of its modules, outside a member access or an object key.
 *
 * `inventory` lists the same without writing. Both list as `by hand` an export in a file that names none of its
 * modules or declares its new name, `TTLCache` options built outside the call, and a module-level constant in capitals,
 * which Biome refuses. A second run changes nothing.
 *
 * Usage (from the repo root):
 *   pnpm exec tsx cella/alignments/<id>/rename-by-shape.ts inventory backend frontend shared cdc yjs
 *   pnpm exec tsx cella/alignments/<id>/rename-by-shape.ts rewrite   backend frontend shared cdc yjs
 */

import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import { parseArgs } from 'node:util';

const skippedDirs = new Set(['node_modules', 'dist', 'build', 'coverage', 'gen', 'drizzle', 'public', 'alignments', '.git']);
const scanned = new Set(['.ts', '.tsx', '.mts']);
/** Paths Biome's linter skips, as `biome.jsonc` says: a constant in capitals stays there. */
const unlinted = ['backend/emails/renderer/', 'backend/emails/components/primitives/'];

/** Config keys, options and props that no library takes under the same name. */
const words: Record<string, string> = {
  maxBodySize: 'maxBodyBytes',
  tracedRequests: 'traceRequests',
  hiddenMemberCount: 'hideMemberCount',
  fillStatus: 'showFillStatus',
};

/** A config block to its renamed keys: Uppy and an app's own schemas keep a `maxFileSize` of their own. */
const keysByBlock: Record<string, Record<string, string>> = {
  uploads: { maxFileSize: 'maxFileBytes' },
  localBlobStorage: { maxFileSize: 'maxFileBytes', maxTotalSize: 'maxTotalBytes' },
};

/** Hono's `bodyLimit` and lru-cache keep their `maxSize`. */
const ttlCacheOptions: Record<string, string> = { maxSize: 'maxEntries', defaultTtl: 'defaultTtlMs' };

/** An export to its new name and the ends of the module paths it is imported from. */
const exportsByName: Record<string, [name: string, modules: string[]]> = {
  channelTabsInMenu: ['showsChannelTabsInMenu', ['common/page/tab-routes']],
  linkCardTypeValues: ['linkCardTypes', ['documents/blocknote-schema-configs']],
  tenantStatusValues: ['tenantStatuses', ['tenants/tenants-db']],
  authMethodsEnum: ['knownAuthMethods', ['auth/core/auth-methods', 'auth/core']],
  secretColumns: ['secretColumnsByTable', ['db/secret-columns']],
  secretLookingColumns: ['secretLookingColumnsByTable', ['db/secret-columns']],
  auditedColumns: ['auditedColumnsByTable', ['db/audited-columns']],
  nullChannelIds: ['nullChannelIdColumns', ['lib/create-activity']],
  panelGlideDuration: ['panelGlideMs', ['resizable-panels/panel-group']],
  tooltipDelay: ['tooltipDelayMs', ['ui/tooltip']],
  tooltipTimeout: ['tooltipTimeoutMs', ['ui/tooltip']],
  accountSetValues: ['accountSets', ['user/search-params-schemas']],
};

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
const namesModule = (text: string, module: string) => new RegExp(`['"/]${escaped(module)}['"]`).test(text);
const lineOf = (text: string, index: number) => text.slice(0, index).split('\n').length;
const nextNonSpace = (text: string, from: number) => from + Math.max(0, text.slice(from).search(/\S/));

/** Whether a word at `start` begins an object key or a member: first on its line, or after `{`, `,` or `;`. */
const atKeyPosition = (text: string, start: number) => /(^|[{,;])\s*$/.test(text.slice(text.lastIndexOf('\n', start - 1) + 1, start));

/** Whether the word at `start` is read off an object (`a.word`), which a spread (`...word`) is not. */
const isMember = (text: string, start: number) => text[start - 1] === '.' && text.slice(start - 3, start) !== '...';

/** The index of the bracket that closes the one at `open`; the `>` of an arrow closes nothing. */
function closing(text: string, open: number): number {
  const close = text[open] === '(' ? ')' : text[open] === '{' ? '}' : '>';
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === text[open]) depth++;
    else if (text[i] === close && !(close === '>' && text[i - 1] === '=')) depth--;
    if (depth === 0) return i;
  }
  return text.length;
}

/** The object literal `block` with its own keys renamed; a shorthand keeps its value: `{ maxSize }` is `{ maxEntries: maxSize }`. */
function renameKeys(block: string, renames: Record<string, string>, label: string, found: string[]): string {
  let depth = 0;
  let result = '';
  for (let i = 0; i < block.length; ) {
    const key = depth === 1 && !/[\w$.]/.test(block[i - 1] ?? '') && atKeyPosition(block, i) ? /^([\w$]+)(\s*)([:,}])?/.exec(block.slice(i)) : null;
    if (key?.[3] && Object.hasOwn(renames, key[1])) {
      found.push(`${label}${key[1]}`);
      result += key[3] === ':' ? renames[key[1]] : `${renames[key[1]]}: ${key[1]}`;
      i += key[1].length;
      continue;
    }
    const char = block[i++];
    if ('{[('.includes(char)) depth++;
    if ('}])'.includes(char)) depth--;
    result += char;
  }
  return result;
}

/** The text with the renames applied, what was found and what is left by hand. */
function rename(text: string, file: string): { text: string; found: string[]; byHand: string[] } {
  const found: string[] = [];
  const byHand: string[] = [];
  let next = text;

  next = next.replace(new RegExp(`\\b(${Object.keys(words).join('|')})\\b`, 'g'), (old) => {
    found.push(old);
    return words[old];
  });

  const blocks = Object.keys(keysByBlock).join('|');
  next = next.replace(new RegExp(`(?<![\\w$])(${blocks})(\\??\\.)([\\w$]+)\\b`, 'g'), (read, block: string, dot: string, key: string) => {
    if (!Object.hasOwn(keysByBlock[block], key)) return read;
    found.push(`${block}.${key}`);
    return `${block}${dot}${keysByBlock[block][key]}`;
  });
  for (const { index, 0: match, 1: block } of [...next.matchAll(new RegExp(`(?<![\\w$.])(${blocks})\\s*\\??:\\s*\\{`, 'g'))].reverse()) {
    const open = index + match.length - 1;
    const close = closing(next, open);
    next = next.slice(0, open) + renameKeys(next.slice(open, close + 1), keysByBlock[block], `${block}.`, found) + next.slice(close + 1);
  }
  const destructuring = new RegExp(`\\{([^{}]*)\\}(\\s*=\\s*[\\w$.?]*?(?<![\\w$])(${blocks}))(?![\\w$?.])`, 'g');
  next = next.replace(destructuring, (whole, pattern: string, source: string, block: string) => {
    const renamed = pattern.replace(/(^|,)(\s*)([\w$]+)(?![\w$])(\s*:)?/g, (entry, comma: string, space: string, key: string, colon?: string) => {
      if (!Object.hasOwn(keysByBlock[block], key)) return entry;
      found.push(`${block}.${key}`);
      return `${comma}${space}${keysByBlock[block][key]}${colon ?? `: ${key}`}`;
    });
    return renamed === pattern ? whole : `{${renamed}}${source}`;
  });

  if (namesModule(next, 'lib/ttl-cache')) {
    for (const { index, 0: match } of [...next.matchAll(/\bnew TTLCache\s*/g)].reverse()) {
      let open = index + match.length;
      if (next[open] === '<') open = nextNonSpace(next, closing(next, open) + 1);
      if (next[open] !== '(') continue;
      const close = closing(next, open);
      const argument = nextNonSpace(next, open + 1);
      if (next[argument] !== '{') {
        byHand.push(`TTLCache options built outside the call at line ${lineOf(next, index)}`);
        continue;
      }
      next = next.slice(0, argument) + renameKeys(next.slice(argument, close), ttlCacheOptions, 'TTLCache ', found) + next.slice(close);
    }
  }

  for (const [old, [name, modules]] of Object.entries(exportsByName)) {
    // A file that declares the new name itself is left by hand: the renamed uses would read that declaration
    const imported = modules.some((module) => namesModule(next, module)) && !new RegExp(`\\b(const|let|function|class)\\s+${name}\\b`).test(next);
    next = next.replace(new RegExp(`(?<![\\w$])${old}(?![\\w$])`, 'g'), (word, start: number, all: string) => {
      const end = start + word.length;
      if (isMember(all, start) || (atKeyPosition(all, start) && /^\s*\??:(?!:)/.test(all.slice(end, end + 20)))) return word;
      (imported ? found : byHand).push(old);
      return imported ? name : word;
    });
  }

  const capitals = [...next.matchAll(/^(?:export\s+)?const\s+(_?[A-Z][A-Z0-9_]*)\b/gm)]
    .filter(({ 1: name }) => /[A-Z].*[A-Z]/.test(name))
    .map(({ index, 1: name }) => `${name}:${lineOf(next, index)}`);
  if (capitals.length && !unlinted.some((path) => file.includes(path))) byHand.push(`in capitals ${capitals.join(' ')}`);

  return { text: next, found, byHand };
}

function* filesUnder(path: string): Generator<string> {
  if (statSync(path).isFile()) {
    yield path;
    return;
  }
  for (const entry of readdirSync(path, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!skippedDirs.has(entry.name)) yield* filesUnder(join(path, entry.name));
    } else if (scanned.has(extname(entry.name))) {
      yield join(path, entry.name);
    }
  }
}

const { positionals } = parseArgs({ allowPositionals: true });
const [mode, ...roots] = positionals;
if ((mode !== 'inventory' && mode !== 'rewrite') || !roots.length) {
  console.error('Usage: rename-by-shape.ts <inventory|rewrite> <roots…>');
  process.exit(1);
}

let changed = 0;
for (const root of roots.filter(existsSync)) {
  for (const file of filesUnder(root)) {
    const before = readFileSync(file, 'utf8');
    const { text, found, byHand } = rename(before, file);
    if (byHand.length) console.info(`by hand  ${file}: ${[...new Set(byHand)].join(', ')}`);
    if (text === before) continue;
    changed++;
    console.info(`${mode === 'rewrite' ? 'rewrote ' : 'would   '} ${file}: ${[...new Set(found)].join(', ')}`);
    if (mode === 'rewrite') writeFileSync(file, text);
  }
}
console.info(`${changed} files ${mode === 'rewrite' ? 'rewritten' : 'to rewrite'}`);
