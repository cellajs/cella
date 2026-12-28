// review:unreviewed

/**
 * Codemod: entity facts are read from `hierarchy`, and an id column key from `entityIdColumnKey(type)`.
 *
 * `rewrite` changes every .ts and .tsx file under the roots, and the code blocks of .md and .mdx files:
 * - `appConfig.entityTypes`, `.channelEntityTypes` and `.productEntityTypes` become `hierarchy.allTypes`, `.channelTypes`
 *   and `.productTypes`; a Drizzle `enum:` wraps the list in `nonEmpty(...)`, which gives the tuple it takes.
 * - `appConfig.entityIdColumnKeys[type]` and `hierarchy.idColumnKeys[type]` become `entityIdColumnKey(type)`.
 * - `isChannel` and `isProduct` imported from `shared` become `hierarchy.isChannel` and `hierarchy.isProduct`.
 * - `config.default.ts` loses the four copies, and `permissions-config.ts` imports the hierarchy.
 * - A test's `vi.mock('shared')` factory loses the properties that repeated these facts.
 * - The file's `shared` import gains and loses names to match.
 * Run the formatter afterwards (`pnpm lint:fix`): it sorts the imports and closes the gaps.
 * It prints what it leaves for a person: the id key map read whole, a file with its own `hierarchy`, a renamed import and a
 * `shared` import it could not extend. `inventory` prints the same without writing. A second run changes nothing.
 *
 * Usage (from the repo root): <run> one-form-per-hierarchy-fact.ts <inventory|rewrite> <roots…>
 */

import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import { parseArgs } from 'node:util';

const skippedDirs = new Set(['node_modules', 'dist', 'build', 'coverage', 'gen', 'drizzle', 'public', 'alignments', '.git', '.claude', '.scratch', '.todos', '_ref', '_diff', '_codemod']);
const scanned = new Set(['.ts', '.tsx', '.mts', '.md', '.mdx']);

const listNames: Record<string, string> = { entityTypes: 'allTypes', channelEntityTypes: 'channelTypes', productEntityTypes: 'productTypes' };
const guards = ['isChannel', 'isProduct'];
/** How a file of `shared/config` reaches `appConfig`. */
const ownConfigImport = /import \{ appConfig \} from '\.\.\/src\/config-builder\/app-config\.ts';\n/;
/** Before a name that is neither a property (`a.name`, but `...name` is one) nor quoted. */
const notAMember = `(?<![\\w$'"])(?<!(?<!\\.\\.)\\.)`;

interface Outcome {
  text: string;
  sites: Record<string, number>;
  notes: string[];
}

/** The index past the bracket that closes the one at `open`. */
function closeOf(text: string, open: number): number {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if ('[({'.includes(text[i])) depth++;
    else if ('])}'.includes(text[i]) && --depth === 0) return i + 1;
  }
  return -1;
}

const lineOf = (text: string, index: number) => text.slice(0, index).split('\n').length;

function rewrite(source: string, isDoc: boolean): Outcome {
  const sites: Record<string, number> = {};
  const notes: string[] = [];
  const count = (kind: string, n = 1) => {
    if (n) sites[kind] = (sites[kind] ?? 0) + n;
  };
  let text = source;

  // A mock's restated facts go first: `isChannel: x.isChannel`, `channelEntityTypes: x.channelTypes`.
  const restated = /[ \t]*\b(?:(isChannel|isProduct):\s*[\w.]+\.\1|(?:entityTypes|channelEntityTypes|productEntityTypes|entityIdColumnKeys):\s*[\w.]+\.(?:allTypes|channelTypes|productTypes|idColumnKeys))\b(?!\s*[[(.])(,[ \t]*\n?|(?=\s*\}))/g;
  if (/\bvi\.(?:do)?[mM]ock\('shared'/.test(text)) {
    text = text.replace(restated, () => {
      count('mock property');
      return '';
    });
    if (sites['mock property']) {
      // An `appConfig` left with nothing of its own goes too: the spread of the real module holds it.
      if (/\bimportOriginal\b/.test(text)) text = text.replace(/[ \t]*\bappConfig:\s*\{\s*(?:\.\.\.[\w.]+,?\s*)?\}(?:,[ \t]*\n?|(?=\s*\}))/g, '');
    }
  }

  // `config.default.ts` stops declaring the copies.
  text = text.replace(/^(?: {2}\/\*\*.*\*\/\n)? {2}(?:(?:entityTypes|channelEntityTypes|productEntityTypes): nonEmpty\(hierarchy\.\w+\)|entityIdColumnKeys: hierarchy\.idColumnKeys),\n\n?/gm, () => {
    count('config key');
    return '';
  });
  if (sites['config key'] && !/\bnonEmpty\(/.test(text)) text = text.replace(/import \{ nonEmpty \} from '[^']*';\n/, '');

  // Lists, with the tuple a Drizzle `enum:` takes.
  text = text.replace(/(\benum:\s*)?\bappConfig\s*\.\s*(entityTypes|channelEntityTypes|productEntityTypes)\b/g, (_, enumKey: string | undefined, name: string) => {
    count('list');
    const list = `hierarchy.${listNames[name]}`;
    return enumKey ? `${enumKey}nonEmpty(${list})` : list;
  });

  // Id keys.
  for (const map of [/\bappConfig\s*\.\s*entityIdColumnKeys\s*\[/, /\bhierarchy\s*\.\s*idColumnKeys\s*\[/]) {
    for (let match = map.exec(text); match; match = map.exec(text)) {
      const open = match.index + match[0].length - 1;
      const end = closeOf(text, open);
      if (end < 0) break;
      text = `${text.slice(0, match.index)}entityIdColumnKey(${text.slice(open + 1, end - 1)})${text.slice(end)}`;
      count('id key');
    }
  }
  for (const match of text.matchAll(/\b(?:appConfig\s*\.\s*entityIdColumnKeys|hierarchy\s*\.\s*idColumnKeys)\b/g)) {
    notes.push(`${lineOf(text, match.index)}: reads the whole id key map; write \`hierarchy.allTypes\` with \`entityIdColumnKey(type)\`, or \`EntityIdColumnKey<T>\` for its type`);
  }
  if (isDoc) return { text, sites, notes };

  // Guards imported from `shared`.
  const sharedImport = /import\s*\{([^}]*)\}\s*from\s*'shared';/;
  const imported = (sharedImport.exec(text)?.[1] ?? '').split(',').map((name) => name.trim()).filter(Boolean);
  for (const guard of guards) {
    if (imported.some((name) => name.startsWith(`${guard} as `))) notes.push(`1: imports \`${guard}\` under another name`);
    if (!imported.includes(guard)) continue;
    const body = text.replace(sharedImport, (whole) => ' '.repeat(whole.length));
    const uses = [...body.matchAll(new RegExp(`${notAMember}(?<!\\bconst )${guard}\\b(?!\\s*:)`, 'g'))];
    for (const { index } of uses.toReversed()) text = `${text.slice(0, index)}hierarchy.${text.slice(index)}`;
    count('guard', uses.length);
    imported.splice(imported.indexOf(guard), 1);
  }

  if (text === source) return { text, sites, notes };

  // The import: names now used, names no longer used. Imports, comments and quoted text name nothing.
  const body = text.replace(/import\s[^;]*?from\s*'[^']*';|\/\*[\s\S]*?\*\/|(?<!:)\/\/.*|'[^'\n]*'|"[^"\n]*"/g, '');
  const uses = (name: string) => new RegExp(`${notAMember}${name}\\b(?!:)`).test(body);
  const importsElsewhere = (name: string) => new RegExp(`import\\s[^;]*\\b${name}\\b[^;]*from\\s*'(?!shared')[^']*';`).test(text);
  const declares = (name: string) => new RegExp(`\\b(?:const|let)\\s+(?:\\{[^}]*\\b)?${name}\\b`).test(body);
  const names = imported.filter((name) => name !== 'appConfig' || uses('appConfig'));
  for (const name of ['entityIdColumnKey', 'hierarchy', 'nonEmpty']) {
    if (uses(name) && !names.includes(name) && !importsElsewhere(name) && !declares(name)) names.push(name);
  }
  if (sharedImport.test(text)) {
    text = text.replace(sharedImport, names.length ? `import { ${names.join(', ')} } from 'shared';` : '');
  } else if (ownConfigImport.test(text) && names.join() === 'hierarchy') {
    text = text.replace(ownConfigImport, uses('appConfig') ? "$&import { hierarchy } from './hierarchy-config.ts';\n" : "import { hierarchy } from './hierarchy-config.ts';\n");
  } else if (names.length) {
    notes.push(`1: no \`import { … } from 'shared'\` to extend with ${names.join(', ')}`);
  }
  if (/\bhierarchy\s*(?::\s*(?!typeof\b)[A-Z]|=[^=>])|\bconst\s*\{[^}]*\bhierarchy\b/.test(body) && (sites.list || sites.guard) && !/\bvi\.mock\('shared'/.test(text)) {
    notes.push('1: the file declares its own `hierarchy`: check which one each rewritten line reads');
  }
  return { text, sites, notes };
}

function* filesBelow(path: string): Generator<string> {
  if (statSync(path).isFile()) {
    if (scanned.has(extname(path))) yield path;
    return;
  }
  for (const entry of readdirSync(path, { withFileTypes: true })) {
    if (entry.isDirectory() ? skippedDirs.has(entry.name) : !entry.isFile()) continue;
    yield* filesBelow(join(path, entry.name));
  }
}

const { positionals } = parseArgs({ allowPositionals: true });
const [mode, ...roots] = positionals;
if ((mode !== 'inventory' && mode !== 'rewrite') || !roots.length) throw new Error('Usage: <inventory|rewrite> <roots…>');

const totals: Record<string, Record<string, number>> = {};
let changedFiles = 0;
for (const root of roots.filter((path) => existsSync(path))) {
  const perRoot: Record<string, number> = {};
  for (const file of filesBelow(root)) {
    const source = readFileSync(file, 'utf8');
    const { text, sites, notes } = rewrite(source, /\.mdx?$/.test(file));
    for (const note of notes) console.info(`by hand  ${file}:${note}`);
    if (text === source) continue;
    changedFiles++;
    perRoot.files = (perRoot.files ?? 0) + 1;
    for (const [kind, n] of Object.entries(sites)) perRoot[kind] = (perRoot[kind] ?? 0) + n;
    if (mode === 'rewrite') writeFileSync(file, text);
    else console.info(`${file}: ${Object.entries(sites).map(([kind, n]) => `${n} ${kind}`).join(', ')}`);
  }
  totals[root] = perRoot;
}
console.table(totals);
console.info(`${changedFiles} file(s) ${mode === 'rewrite' ? 'changed' : 'to change'}`);
