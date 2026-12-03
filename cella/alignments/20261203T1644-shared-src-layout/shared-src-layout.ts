/**
 * Codemod: `shared/src` is laid out by subject, and a file one package reads lives in that package.
 *
 * `rewrite` moves every file of `MOVES` that still sits at its old path, then re-points what names a moved file in a
 * .ts, .tsx, .mts or .mjs file under the roots: a module specifier (`from`, `import`, `import(`, `require(`,
 * `declare module` and the vitest mock calls), bare (`shared/utils/media-ref`) or relative, and a quoted path that
 * carries its `.ts` extension. An import of `shared/utils/worker-env` that names a replication constant splits in two.
 * A `<path>#<export>` reference in a .yml file under the roots follows too. `inventory` lists all of it without writing.
 *
 * A relative specifier is rewritten only where it stopped resolving, so a second run changes nothing.
 *
 * Usage (from the repo root):
 *   pnpm exec tsx cella/alignments/<id>/shared-src-layout.ts inventory backend frontend shared cdc yjs sdk cella
 *   pnpm exec tsx cella/alignments/<id>/shared-src-layout.ts rewrite   backend frontend shared cdc yjs sdk cella
 */

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { dirname, extname, join, normalize, relative } from 'node:path/posix';

const SRC = 'shared/src';
const SKIP_DIRS = new Set(['node_modules', 'dist', 'build', 'coverage', 'gen', 'drizzle', 'public', 'alignments', '.git', '.claude', '.scratch', '.todos']);
const SCANNED = new Set(['.ts', '.tsx', '.mts', '.mjs']);
const REFERENCED = new Set(['.yml', '.yaml']);

/** The files `names` of `folder`, each to the same name in `to`. */
const files = (folder: string, to: string, names: string[]): [string, string][] => names.map((name) => [`${folder}/${name}.ts`, `${to}/${name}.ts`]);

/** Old path to new, tests beside their files. */
const MOVES: Record<string, string> = Object.fromEntries([
  ...files(`${SRC}/utils`, `${SRC}/documents`, [
    'blocknote-schema-configs',
    'blocknote-server-schema',
    'derive-description-core',
    'derive-description-core.test',
    'document-limits',
    'media-ref',
    'media-ref.test',
    'text-from-block',
    'text-from-block.test',
    'validate-block-media-urls',
    'yjs-protocol',
    'yjs-seed',
    'yjs-seed.test',
    'yjs-token',
    'yjs-token.test',
  ]),
  ...files(SRC, `${SRC}/service`, ['health-app', 'health-app.test', 'keep-on-disk', 'keep-on-disk.test']),
  ...files(`${SRC}/utils`, `${SRC}/service`, [
    'checkout-release',
    'event-loop-monitor',
    'event-loop-monitor.test',
    'listen-host',
    'postgres-tls',
    'wait-for-backend',
    'worker-env',
    'worker-lifecycle',
  ]),
  ...files(SRC, `${SRC}/telemetry`, [
    'otel',
    'otel.test',
    'otel-request-spans.test',
    'otel-log-transport',
    'otel-resource',
    'otlp-sink',
    'pino',
    'pino.test',
    'pool-metrics',
    'process-metrics',
    'tracing',
  ]),
  ...files(`${SRC}/tracing`, `${SRC}/telemetry/tracing`, [
    'redacting-span-processor',
    'span-names',
    'span-store-processor',
    'span-store-processor.test',
    'tracing',
    'tracing.test',
  ]),
  ...files(`${SRC}/utils`, `${SRC}/telemetry`, ['failed-query', 'failed-query.test', 'scrub-url', 'scrub-url.test']),
  ...files(SRC, `${SRC}/sync`, ['seen-tracked', 'seen-window', 'stream-ping', 'stream-signal-types', 'sync-pace']),
  ...files(`${SRC}/utils`, `${SRC}/sync`, ['array-delta', 'hlc', 'spread-hash']),
  ...files(`${SRC}/permissions`, `${SRC}/sync`, ['permission-row-data']),
  ...files(`${SRC}/utils`, SRC, [
    'embedded-session',
    'file-kind',
    'i18n-text',
    'is-cdn-url',
    'is-cdn-url.test',
    'locale-namespaces',
    'monitoring-dsn',
    'monitoring-dsn.test',
    'notification-link',
    'notification-link.test',
    'session-lost',
    'storage-key',
    'tool-ports',
    'upload-visibility',
  ]),
  ...files(`${SRC}/config-builder`, SRC, ['config-switch', 'frontend-csp']),
  ...files(SRC, `${SRC}/testing`, ['test-db']),
  ...files(`${SRC}/utils`, 'backend/src/utils', ['bench-identity', 'safe-equal', 'safe-equal.test']),
  ...files(`${SRC}/utils`, 'frontend/src/utils', ['get-first-name', 'ws-url']),
  ...files(SRC, 'frontend/src/modules/user', ['decline-hold']),
  ...files(`${SRC}/utils`, 'shared/scripts', ['port-listeners']),
]);

/** A file that is gone, with what an import of it does now. */
const DELETED: Record<string, string> = {
  [`${SRC}/utils/hash-source-id.ts`]: 'build the HLC with formatHlc of shared/sync/hlc',
  [`${SRC}/cli-utils/display.ts`]: 'print the header in the script itself',
  [`${SRC}/schema-evolution/config.ts`]: 'no code read schemaEvolutionPolicy',
};

/** A specifier the export map spelled apart from its file's path. */
const ALIASES: Record<string, string> = { 'shared/blocknote': `${SRC}/utils/text-from-block.ts` };

/** The names of `file` that `to` now exports. */
const SPLIT = {
  file: `${SRC}/service/worker-env.ts`,
  to: `${SRC}/sync/replication.ts`,
  names: new Set(['activityContextPrefix', 'defaultCdcSlotName', 'securityEventPrefix', 'syncBulkMarkerPrefix']),
};

const [mode = 'inventory', ...roots] = process.argv.slice(2);
if (!['inventory', 'rewrite'].includes(mode) || roots.length === 0) {
  console.error('Usage: shared-src-layout.ts <inventory|rewrite> <roots…>');
  process.exit(2);
}
const writes = mode === 'rewrite';
const verb = (done: string, todo: string) => (writes ? done : todo);

const onDisk = (path: string): boolean => existsSync(path) && statSync(path).isFile();
const oldPathOf: Record<string, string> = Object.fromEntries(Object.entries(MOVES).map(([from, to]) => [to, from]));

/** The moves this run makes; `inventory` reads the tree as if they were made. */
const pending = new Map<string, string>();
for (const [from, to] of Object.entries(MOVES)) {
  if (!onDisk(from)) continue;
  if (onDisk(to)) console.log(`both exist, merge ${from} into ${to} by hand and delete it`);
  else pending.set(from, to);
}
for (const [from, to] of pending) console.log(`${verb('moved', 'move')}  ${from} -> ${to}`);
const moved = pending.size;
const arriving = new Set(pending.values());
if (writes) {
  for (const [from, to] of pending) {
    mkdirSync(dirname(to), { recursive: true });
    try {
      execFileSync('git', ['mv', from, to], { stdio: 'pipe' });
    } catch {
      // A file git does not track
      renameSync(from, to);
    }
  }
  pending.clear();
  arriving.clear();
}

/** Whether a file sits at `path` once the pending moves are made. */
const isFile = (path: string): boolean => !pending.has(path) && (arriving.has(path) || onDisk(path));

/** The files a specifier's path may name. */
const candidates = (path: string): string[] => [path, `${path}.ts`, `${path}.tsx`, `${path}/index.ts`];

/**
 * Where a relative specifier of `file` points now, when it stopped resolving: at the new path of a moved file it
 * named, or, in a file that moved itself, at what it named from its old folder.
 */
function relativeTarget(file: string, specifier: string): string | undefined {
  const here = candidates(normalize(join(dirname(file), specifier)));
  if (here.some(isFile)) return undefined;
  const named = here.find((path) => path in MOVES);
  if (named) return MOVES[named];
  const oldPath = oldPathOf[file];
  if (!oldPath) return undefined;
  const there = candidates(normalize(join(dirname(oldPath), specifier)));
  const namedBefore = there.find((path) => path in MOVES);
  return namedBefore ? MOVES[namedBefore] : there.find((path) => isFile(path) && !(path in DELETED));
}

const withoutExtension = (path: string): string => path.replace(/\.tsx?$/, '');

/** The bare specifier of `target` for an import in `file`; undefined where `file` cannot name it by one. */
function bareSpecifier(target: string, file: string): string | undefined {
  if (target.startsWith(`${SRC}/`)) return `shared/${withoutExtension(target.slice(SRC.length + 1))}`;
  if (target.startsWith('backend/src/') && file.startsWith('backend/')) return `#/${withoutExtension(target.slice('backend/src/'.length))}`;
  if (target.startsWith('frontend/src/') && file.startsWith('frontend/')) return `~/${withoutExtension(target.slice('frontend/src/'.length))}`;
  return undefined;
}

/** The relative specifier of `target` for `file`, with its extension where `written` carried one. */
function relativeSpecifier(target: string, file: string, written: string): string {
  const path = relative(dirname(file), target);
  const specifier = path.startsWith('.') ? path : `./${path}`;
  return /\.[cm]?[jt]sx?$/.test(written) ? specifier : withoutExtension(specifier);
}

/** A file that left `shared` names what stayed there by its bare specifier. */
const leftShared = (file: string): boolean => file in oldPathOf && !file.startsWith('shared/');

/** Whether `file` may name `target` by a relative path: a file of `shared`, or one of its own package. */
const namesRelatively = (file: string, target: string): boolean =>
  (target.startsWith('shared/') && !leftShared(file)) || target.split('/')[0] === file.split('/')[0];

/** Whether a specifier written in `file` names the file that `SPLIT` divides. */
const namesSplitFile = (file: string, written: string): boolean =>
  written.startsWith('.') ? candidates(normalize(join(dirname(file), written))).includes(SPLIT.file) : written === bareSpecifier(SPLIT.file, file);

/** The specifier to write in place of `written`, undefined to keep it; a reason goes to `byHand` where none can be written. */
function nextSpecifier(file: string, written: string, byHand: string[]): string | undefined {
  if (written.startsWith('.')) {
    const target = relativeTarget(file, written);
    if (!target || target === file) return undefined;
    if (namesRelatively(file, target)) return relativeSpecifier(target, file, written);
    const bare = bareSpecifier(target, file);
    if (!bare) byHand.push(`${written} is now ${target}`);
    return bare;
  }
  if (written !== 'shared' && !written.startsWith('shared/')) return undefined;
  const oldPath = ALIASES[written] ?? `${SRC}/${written.slice('shared/'.length)}.ts`;
  if (oldPath in DELETED) byHand.push(`${written} is deleted: ${DELETED[oldPath]}`);
  const target = MOVES[oldPath];
  if (!target) return undefined;
  const bare = bareSpecifier(target, file);
  if (!bare) byHand.push(`${written} is now ${target}`);
  return bare;
}

const SPECIFIER =
  /(\bfrom\s*|\bimport\s*\(\s*|\bimport\s+|\brequire\s*\(\s*|\bdeclare\s+module\s+|\bvi\.(?:mock|doMock|unmock|doUnmock|importActual|importMock)\s*\(\s*)(['"])([^'"\n]+)\2/g;
const QUOTED_FILE = /(['"`])((?:\.\.?\/|shared\/src\/)[^'"`\n]*\.tsx?)\1/g;
const NAMED_IMPORT = /^([ \t]*)(import|export)(\s+type)?\s*\{([^}]*)\}\s*from\s*(['"])([^'"\n]+)\5;?/gm;
/** A use of a module the named-import split does not read: a re-export of everything, a namespace, a dynamic import, a mock. */
const WHOLE_MODULE = /(\bexport\s*\*\s*from\s*|\bimport\s*\*\s*as\s+\w+\s*from\s*|\bimport\s*\(\s*|\bvi\.(?:mock|doMock)\s*\(\s*)(['"])([^'"\n]+)\2/g;

/** One file's text with its specifiers and quoted paths re-pointed, each recorded as `old -> new`. */
function rewriteSource(file: string, source: string, changes: string[], byHand: string[]): string {
  const specifiers = source.replace(SPECIFIER, (match, before: string, quote: string, written: string) => {
    const next = nextSpecifier(file, written, byHand);
    if (!next || next === written) return match;
    changes.push(`${written} -> ${next}`);
    return before + quote + next + quote;
  });
  const paths = specifiers.replace(QUOTED_FILE, (match, quote: string, written: string) => {
    const target = written.startsWith('shared/src/') ? (isFile(written) ? undefined : MOVES[written]) : relativeTarget(file, written);
    if (!target || target === file) return match;
    if (written.startsWith('.') && !namesRelatively(file, target)) {
      const reason = `${written} is now ${target}`;
      if (!byHand.includes(reason)) byHand.push(reason);
      return match;
    }
    const next = written.startsWith('shared/src/') ? target : relativeSpecifier(target, file, written);
    changes.push(`${written} -> ${next}`);
    return quote + next + quote;
  });
  const split = paths.replace(NAMED_IMPORT, (match, indent: string, keyword: string, type: string | undefined, list: string, quote: string, written: string) => {
    if (!namesSplitFile(file, written)) return match;
    const items = list
      .replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g, '')
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean);
    const leaves = (item: string) => SPLIT.names.has(item.replace(/^type\s+/, '').split(/\s+as\s+/)[0]);
    const [leaving, staying] = [items.filter(leaves), items.filter((item) => !leaves(item))];
    if (leaving.length === 0) return match;
    const to = written.startsWith('.') ? relativeSpecifier(SPLIT.to, file, written) : bareSpecifier(SPLIT.to, file);
    const statement = (names: string[], specifier: string) => `${indent}${keyword}${type ?? ''} { ${names.join(', ')} } from ${quote}${specifier}${quote};`;
    changes.push(`${leaving.join(', ')}: ${written} -> ${to}`);
    return [...(staying.length ? [statement(staying, written)] : []), statement(leaving, to ?? written)].join('\n');
  });
  const moved = [...SPLIT.names].filter((name) => split.includes(name));
  for (const [, use, , written] of split.matchAll(WHOLE_MODULE)) {
    if (!namesSplitFile(file, written) || (moved.length === 0 && !use.startsWith('export'))) continue;
    byHand.push(`${written}: ${[...SPLIT.names].join(', ')} are exports of ${bareSpecifier(SPLIT.to, file)}`);
  }
  return split;
}

/** One .yml file's text with its `<path>#<export>` references re-pointed. */
function rewriteReferences(source: string, changes: string[]): string {
  return source.replace(/shared\/src\/[\w./-]+\.ts(?=#)/g, (written) => {
    const target = isFile(written) ? undefined : MOVES[written];
    if (!target) return written;
    changes.push(`${written} -> ${target}`);
    return target;
  });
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
    } else if ((SCANNED.has(extname(entry.name)) && !/\.gen\.tsx?$/.test(entry.name)) || REFERENCED.has(extname(entry.name))) out.push(full);
  }
}

const found: string[] = [];
for (const root of roots) collect(normalize(root), found);

let total = 0;
let open = 0;
for (const path of found) {
  const source = readFileSync(path, 'utf8');
  const file = pending.get(path) ?? path;
  const changes: string[] = [];
  const byHand: string[] = [];
  const next = REFERENCED.has(extname(path)) ? rewriteReferences(source, changes) : rewriteSource(file, source, changes, byHand);
  for (const reason of byHand) console.log(`by hand  ${file}: ${reason}`);
  open += byHand.length;
  if (changes.length === 0) continue;
  total += changes.length;
  for (const change of changes) console.log(`${verb('rewrote', 'rewrite')}  ${file}: ${change}`);
  if (writes) writeFileSync(path, next);
}

console.log(`\n${moved} files ${verb('moved', 'to move')}, ${total} specifiers and paths ${verb('rewritten', 'to rewrite')}, ${open} by hand${writes ? '' : ' (inventory: nothing written)'}`);
