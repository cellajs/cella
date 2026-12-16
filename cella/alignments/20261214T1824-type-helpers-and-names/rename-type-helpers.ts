// review:reviewed by:flipvanhaaren (2026-12-16, bb4170e8)

/**
 * Codemod: the key helpers come from `shared/utils/object-keys`, and three identifiers have a new name.
 *
 * `rewrite` renames every whole-word use of an old identifier (`IDENTIFIERS`), re-points an import of the two
 * frontend helper files the template deleted (`MODULES`), and moves `objectEntries` out of an import from `shared`
 * into one from `shared/utils/object-keys`. `inventory` lists the same without writing. A second run changes nothing.
 *
 * It leaves the import order to Biome: `pnpm check` sorts and merges what the rewrite added.
 *
 * Usage (from the repo root):
 *   pnpm exec tsx cella/alignments/<id>/rename-type-helpers.ts inventory backend frontend shared cdc
 *   pnpm exec tsx cella/alignments/<id>/rename-type-helpers.ts rewrite   backend frontend shared cdc
 */

import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import { parseArgs } from 'node:util';

const SKIP_DIRS = new Set(['node_modules', 'dist', 'build', 'coverage', 'gen', 'drizzle', 'public', 'alignments', '.git', '.claude', '.scratch', '.todos']);
const SCANNED = new Set(['.ts', '.tsx', '.mts']);

const IDENTIFIERS: Record<string, string> = {
  typedEntries: 'objectEntries',
  ErrorSchemaType: 'ApiErrorBody',
  MembershipBaseModel: 'MembershipBase',
};

/** Import paths of the deleted frontend files, and the one file that holds both helpers. */
const MODULES = ['~/utils/object-keys', '~/utils/object-entries'];
const keysModule = 'shared/utils/object-keys';

/** The text with the renames applied, and what was found. */
function rename(text: string): { text: string; found: string[] } {
  const found: string[] = [];

  const names = new RegExp(`\\b(${Object.keys(IDENTIFIERS).join('|')})\\b`, 'g');
  let next = text.replace(names, (old) => {
    found.push(old);
    return IDENTIFIERS[old];
  });

  for (const path of MODULES) {
    const quoted = new RegExp(`(['"])${path}\\1`, 'g');
    next = next.replace(quoted, (_, quote: string) => {
      found.push(path);
      return `${quote}${keysModule}${quote}`;
    });
  }

  // `shared` exports no `objectEntries`: the specifier moves to an import of its own.
  const fromShared = /import \{([^}]*)\} from (['"])shared\2;\n/g;
  next = next.replace(fromShared, (statement, specifiers: string, quote: string) => {
    const kept = specifiers.split(',').filter((specifier) => !/^\s*objectEntries\s*$/.test(specifier));
    if (kept.length === specifiers.split(',').length) return statement;
    found.push("objectEntries from 'shared'");
    const moved = `import { objectEntries } from ${quote}${keysModule}${quote};\n`;
    return kept.some((specifier) => specifier.trim()) ? `import {${kept.join(',')}} from ${quote}shared${quote};\n${moved}` : moved;
  });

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
    const { text, found } = rename(before);
    if (text === before) continue;
    changed++;
    console.info(`${file}: ${[...new Set(found)].join(', ')}`);
    if (mode === 'rewrite') writeFileSync(file, text);
  }
}
console.info(`${mode}: ${changed} files`);
