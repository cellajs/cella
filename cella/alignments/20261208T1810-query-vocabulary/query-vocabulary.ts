/**
 * Codemod: the files of `frontend/src/query` sit in `lists/`, `writes/` and `sync/`, under names that say what they hold.
 *
 * `rewrite` re-points every module specifier that names a moved file (`PATHS`) in a .ts, .tsx, .mts, .md or .mdx file
 * under the roots: after `from`, in `import`, `import(`, `typeof import(`, `require(` and the vitest mock calls, with or
 * without its extension. A path written out as `frontend/src/query/<file>.ts`, or as `` `~/query/<file>` `` in
 * backticks, follows too. A named import from a file whose exports went to several files (`SPLIT`) becomes one import
 * per file; a namespace import, a mock or a dynamic import of such a file is reported for a hand edit, as is a mock
 * factory of a file that now also holds another file's exports. Each identifier of `NAMES` is renamed whole-word in the
 * same pass. `inventory` lists all of it without writing.
 *
 * It moves no file: the upgrade brings the template's files. A second run changes nothing.
 *
 * Usage (from the repo root):
 *   pnpm exec tsx cella/alignments/<id>/query-vocabulary.ts inventory frontend/src cella
 *   pnpm exec tsx cella/alignments/<id>/query-vocabulary.ts rewrite   frontend/src cella
 */

import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import { parseArgs } from 'node:util';

const SKIP_DIRS = new Set(['node_modules', 'dist', 'build', 'coverage', 'gen', 'drizzle', 'public', 'alignments', '.git', '.claude', '.scratch', '.todos']);
const SCANNED = new Set(['.ts', '.tsx', '.mts', '.md', '.mdx']);

/** Old file to new, under `frontend/src/`. */
const PATHS: Record<string, string> = {
  'query/basic/apply-entity-to-lists.ts': 'query/lists/write-rows.ts',
  'query/basic/cache-mutations.ts': 'query/lists/cache-mutations.ts',
  'query/basic/create-optimistic.ts': 'query/writes/create-optimistic.ts',
  'query/basic/create-query-keys.ts': 'query/lists/create-query-keys.ts',
  'query/basic/entity-query-registry.ts': 'query/lists/entity-query-registry.ts',
  'query/basic/fetch-all-pages.ts': 'query/lists/fetch-all-pages.ts',
  'query/basic/find-in-list-cache.ts': 'query/lists/find-in-list-cache.ts',
  'query/basic/flatten.ts': 'query/lists/list-data.ts',
  'query/basic/mutate-query.ts': 'query/lists/list-data.ts',
  'query/basic/infinite-query-options.ts': 'query/lists/infinite-query-options.ts',
  'query/basic/org-tenant-ids.ts': 'query/lists/org-tenant-ids.ts',
  'query/basic/preserve-included.ts': 'query/lists/preserve-included.ts',
  'query/basic/read-whole-list.ts': 'query/lists/read-whole-list.ts',
  'query/basic/resolve-channel-by-slug.ts': 'query/lists/resolve-channel-by-slug.ts',
  'query/basic/sync-stale-state.ts': 'query/lists/sync-stale-state.ts',
  'query/basic/synced-list-options.ts': 'query/lists/synced-list-options.ts',
  'query/basic/types.ts': 'query/lists/types.ts',
  'query/basic/use-channel-list-queries.ts': 'query/lists/use-channel-list-queries.ts',
  'query/basic/use-list-query-total.ts': 'query/lists/use-list-query-total.ts',
  'query/enrichment/ancestor-slugs.ts': 'query/lists/channel-enrichment.ts',
  'query/enrichment/init-channel-enrichment.ts': 'query/lists/channel-enrichment.ts',
  'query/enrichment/types.ts': 'query/lists/channel-enrichment.ts',
  'query/enrichment/helpers.ts': 'modules/me/memberships-cache.ts',
  'query/offline/array-delta.ts': 'query/writes/array-delta.ts',
  'query/offline/batched-update.ts': 'query/writes/batched-update.ts',
  'query/offline/connectivity.ts': 'query/connectivity.ts',
  'query/offline/hlc.ts': 'query/writes/stx.ts',
  'query/offline/stx-utils.ts': 'query/writes/stx.ts',
  'query/offline/lost-replays.ts': 'query/writes/replaced-fields.ts',
  'query/offline/mutation-queue.ts': 'query/writes/mutation-queue.ts',
  'query/offline/mutation-variables.ts': 'query/writes/mutation-variables.ts',
  'query/offline/network-retry.ts': 'query/writes/mutation-retry.ts',
  'query/offline/prepared-mutation.ts': 'query/writes/prepared-mutation.ts',
  'query/offline/product-create.ts': 'query/writes/product-create.ts',
  'query/offline/product-delete.ts': 'query/writes/product-delete.ts',
  'query/offline/product-update.ts': 'query/writes/product-update.ts',
  'query/offline/update-success-utils.ts': 'query/writes/answered-row.ts',
  'query/realtime/background-fill.ts': 'query/sync/background-fill.tsx',
  'query/realtime/stream-sync.tsx': 'query/sync/background-fill.tsx',
  'query/realtime/cache-ops.ts': 'query/sync/cache-ops.ts',
  'query/realtime/catchup-processor.ts': 'query/sync/catchup.ts',
  'query/realtime/channel-deleted.ts': 'query/sync/channel-deleted.ts',
  'query/realtime/channel-updated.ts': 'modules/entities/channel-updated.ts',
  'query/realtime/fetch-prioritizer.ts': 'query/sync/fetch-prioritizer.ts',
  'query/realtime/observed-channels.ts': 'query/sync/on-screen.ts',
  'query/realtime/sync-priority.ts': 'query/sync/on-screen.ts',
  'query/realtime/propagation.ts': 'query/lists/embedding-hosts.ts',
  'query/realtime/signal-handlers.ts': 'query/sync/stream-signals.ts',
  'query/realtime/stream-handler.ts': 'query/sync/stream-changes.ts',
  'query/realtime/stream-manager.ts': 'query/sync/stream-manager.ts',
  'query/realtime/sync-events.ts': 'query/sync/sync-events.ts',
  'query/realtime/sync-store.ts': 'query/sync/sync-store.ts',
  'query/realtime/tab-coordinator.tsx': 'query/sync/tab-coordinator.tsx',
  'query/react-query.ts': 'query/query-meta.ts',
  'query/schema-version-guard.ts': 'query/stale-release.ts',
  // Files an earlier commit of this upgrade deleted, to the file that took their exports. `offline/squash-utils` and
  // `cache-written` are left out: their exports went with the paused-write folding and have no successor.
  'query/offline/prepare-delete.ts': 'query/writes/product-delete.ts',
  'query/realtime/view-declaration.ts': 'query/sync/catchup.ts',
  // Test files, for the paths docs write out.
  'query/basic/read-whole-list.test.ts': 'query/lists/read-whole-list.test.ts',
  'query/basic/tests/apply-entity-to-lists.test.ts': 'query/lists/tests/write-rows.test.ts',
  'query/basic/tests/cache-mutations.test.ts': 'query/lists/tests/cache-mutations.test.ts',
  'query/basic/tests/canonical-home-keys.test.ts': 'query/lists/tests/canonical-home-keys.test.ts',
  'query/basic/tests/change-list-data.test.ts': 'query/lists/tests/change-list-data.test.ts',
  'query/basic/tests/entity-query-registry.test.ts': 'query/lists/tests/entity-query-registry.test.ts',
  'query/basic/tests/list-query-options.test.ts': 'query/lists/tests/list-query-options.test.ts',
  'query/basic/tests/preserve-included.test.ts': 'query/lists/tests/preserve-included.test.ts',
  'query/basic/tests/resolve-channel-by-slug.test.ts': 'query/lists/tests/resolve-channel-by-slug.test.ts',
  'query/basic/tests/sync-stale-state.test.ts': 'query/lists/tests/sync-stale-state.test.ts',
  'query/basic/tests/synced-list-options.test.ts': 'query/lists/tests/synced-list-options.test.ts',
  'query/basic/tests/token-paging.test.ts': 'query/lists/tests/token-paging.test.ts',
  'query/basic/tests/create-optimistic.test.ts': 'query/writes/tests/create-optimistic.test.ts',
  'query/enrichment/tests/ancestor-slugs.test.ts': 'query/lists/tests/channel-enrichment.test.ts',
  'query/enrichment/tests/test-setup.ts': 'query/lists/tests/channel-enrichment-setup.ts',
  'query/offline/tests/batched-update.test.ts': 'query/writes/tests/batched-update.test.ts',
  'query/offline/tests/mutation-pause.test.ts': 'query/writes/tests/mutation-pause.test.ts',
  'query/offline/tests/mutation-variables.test.ts': 'query/writes/tests/mutation-variables.test.ts',
  'query/offline/tests/prepared-mutation.test.ts': 'query/writes/tests/prepared-mutation.test.ts',
  'query/offline/tests/connectivity.test.ts': 'query/tests/connectivity.test.ts',
  'query/offline/tests/network-retry.test.ts': 'query/writes/tests/mutation-retry.test.ts',
  'query/offline/tests/remove-pending-mutations.test.ts': 'query/writes/tests/remove-queued-updates.test.ts',
  'query/offline/tests/stx-utils.test.ts': 'query/writes/tests/stx.test.ts',
  'query/offline/tests/update-success-utils.test.ts': 'query/writes/tests/answered-row.test.ts',
  'query/realtime/cache-ops.test.ts': 'query/sync/cache-ops.test.ts',
  'query/realtime/channel-deleted.test.ts': 'query/sync/channel-deleted.test.ts',
  'query/realtime/description-sync.test.ts': 'query/sync/description-sync.test.ts',
  'query/realtime/fetch-prioritizer.test.ts': 'query/sync/fetch-prioritizer.test.ts',
  'query/realtime/stream-manager.test.ts': 'query/sync/stream-manager.test.ts',
  'query/realtime/sync-events.test.ts': 'query/sync/sync-events.test.ts',
  'query/realtime/sync-store.test.ts': 'query/sync/sync-store.test.ts',
  'query/realtime/tab-coordinator.test.ts': 'query/sync/tab-coordinator.test.ts',
  'query/realtime/catchup-processor.test.ts': 'query/sync/catchup.test.ts',
  'query/realtime/stream-handler.test.ts': 'query/sync/stream-changes.test.ts',
  'query/realtime/observed-channels.test.ts': 'query/sync/on-screen.test.ts',
  'query/realtime/propagation.test.ts': 'query/lists/tests/embedding-hosts.test.ts',
  'query/realtime/channel-updated.test.ts': 'modules/entities/channel-updated.test.ts',
};

/** Files whose exports went to several files: export name to its new file, `*` for every name the table leaves out. */
const SPLIT: Record<string, Record<string, string>> = {
  'query/realtime/membership-ops.ts': {
    invalidateMemberships: 'modules/me/memberships-cache.ts',
    refetchMembershipRoles: 'modules/me/memberships-cache.ts',
    fetchMemberships: 'modules/me/memberships-cache.ts',
    noteAnsweredMembership: 'modules/memberships/member-refresh.ts',
    isAnsweredEcho: 'modules/memberships/member-refresh.ts',
    invalidateMemberQueries: 'modules/memberships/member-refresh.ts',
    markChannelDetailsStale: 'modules/entities/channel-caches.ts',
    invalidateChannelList: 'modules/entities/channel-caches.ts',
    invalidateChannelDetails: 'modules/entities/channel-caches.ts',
    invalidateChannelsInside: 'modules/entities/channel-caches.ts',
  },
  'query/basic/invalidation-helpers.ts': {
    invalidateOnMembershipChange: 'modules/entities/channel-caches.ts',
    '*': 'query/writes/mutation-queue.ts',
  },
  'query/types.ts': {
    QueryOptionsWithKey: 'lib/entity-modules.ts',
    ChannelListQueryMap: 'lib/entity-modules.ts',
    EntitySyncQueryOptions: 'query/sync/background-fill.tsx',
    BuildEntitySyncQueriesParams: 'query/sync/background-fill.tsx',
    '*': 'query/types.ts',
  },
};

/** New files that keep the exports of several old files: a mock factory written for one old file hides the others'. */
const MERGED: Record<string, string[]> = {
  'query/lists/list-data.ts': ['query/basic/mutate-query', 'query/basic/flatten'],
  'query/writes/stx.ts': ['query/offline/hlc', 'query/offline/stx-utils'],
  'query/writes/mutation-queue.ts': ['query/offline/mutation-queue', 'query/basic/invalidation-helpers'],
};

/**
 * Old identifier to new, renamed by whole word in the same pass: in a string, an object key and a comment too. Only names
 * an app's own file can reach are listed, an export or a store member; the template renamed its file-local names itself.
 */
const NAMES: Record<string, string> = {
  getOrgSeq: 'getCursor',
  setOrgSeq: 'moveCursor',
  isOpaqueScope: 'isOpaqueView',
  isViewingPath: 'isPathOnScreen',
  removePendingMutations: 'removeQueuedUpdates',
  reportLostReplay: 'reportReplacedFields',
  ItemData: 'RowBase',
  OrgRoutableItemData: 'OrgRow',
  entityIdsOf: 'rowIdsOf',
  mergeServerResponse: 'mergeAnsweredRow',
  spliceEntitiesIntoListCaches: 'spliceRowsIntoLists',
  mapListItems: 'mapListRows',
  createOptimisticEntity: 'createOptimisticRow',
  removeEntity: 'removeRow',
  liveItems: 'liveRows',
  QueryData: 'ListPage',
  BaseQueryItem: 'ListData',
  InfiniteQueryData: 'PagedList',
  isQueryData: 'isListPage',
  isInfiniteQueryData: 'isPagedList',
  // One function now: an import list that names both keeps one `listRows`.
  getQueryItems: 'listRows',
  flattenInfiniteData: 'listRows',
  syncChunkSize: 'rangeChunkSize',
  excludingRangeReads: 'excludingRangeFetches',
  invalidateEntityDetail: 'markDetailStale',
  StreamSync: 'BackgroundFill',
  buildEntitySyncQueries: 'backgroundFillQueries',
  EntitySyncQueryOptions: 'BackgroundFillQuery',
  BuildEntitySyncQueriesParams: 'BackgroundFillParams',
  propagateEmbeddings: 'patchEmbeddingHosts',
  propagateEmbeddedProduct: 'patchEmbeddingHostsOf',
  processStreamCatchup: 'handleStreamCatchup',
};

const withoutExtension = (path: string) => path.replace(/\.tsx?$/, '');
const extensionOf = (path: string) => path.match(/\.tsx?$/)?.[0] ?? '';
const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** A moved file, by its path under `frontend/src/` without extension. */
const moved = new Map(Object.entries(PATHS).map(([from, to]) => [withoutExtension(from), to]));
const split = new Map(Object.entries(SPLIT).map(([from, names]) => [withoutExtension(from), names]));


/** The path under `frontend/src/` a `~/` specifier names, without extension. */
const aliased = (written: string) => (written.startsWith('~/') ? withoutExtension(written.slice(2)) : undefined);

/** The specifier for a new file, with an extension where the old one had one. */
const specifierOf = (target: string, written: string) => `~/${withoutExtension(target)}${extensionOf(written) ? extensionOf(target) : ''}`;

const SPECIFIER =
  /(\bfrom\s*|\bimport\s*\(\s*|\bimport\s+|\brequire\s*\(\s*|\bvi\.(?:mock|doMock|unmock|doUnmock|importActual|importMock)\s*\(\s*)(['"])([^'"\n]+)\2/g;
const NAMED_IMPORT = /^([ \t]*)(import|export)(\s+type)?\s*\{([^}]*)\}\s*from\s*(['"])([^'"\n]+)\5;?/gm;
const DESTRUCTURED_IMPORT = /\{([^}]*)\}(\s*=\s*await\s+import\s*\(\s*)(['"])([^'"\n]+)\3/g;
/** A use of a module the named-import split does not read: a namespace, a re-export of everything, a dynamic import, a mock. */
const WHOLE_MODULE = /(\bexport\s*\*\s*from\s*|\bimport\s*\*\s*as\s+\w+\s*from\s*|\bimport\s*\(\s*|\bvi\.(?:mock|doMock|importActual|importMock)\s*\(\s*)(['"])([^'"\n]+)\2/g;
const FRONTEND_PATH = new RegExp(`(?<![\\w/.-])frontend/src/(${Object.keys(PATHS).map(escape).join('|')})(?![\\w.-])`, 'g');
const BACKTICKED = new RegExp(`\`~/(${[...moved.keys()].map(escape).join('|')})(\\.tsx?)?\``, 'g');

/** The imported name an import list item binds: `type A as B` reads `A`. */
const importedName = (item: string) => item.replace(/^type\s+/, '').split(/\s+as\s+/)[0].trim();

/** The items of an import list, comments dropped. */
const itemsOf = (list: string) =>
  list
    .replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g, '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);

/** New names two old names share: a file that imported both old names would import the new one twice. */
const SHARED = new Set(Object.values(NAMES).filter((name, index, all) => all.indexOf(name) !== index));
const IMPORT_LIST = /^([ \t]*)import(\s+type)?\s*\{([^}]*)\}\s*from\s*(['"])([^'"\n]+)\4;?(\n?)/gm;

/** One file's text with each shared name imported once: its first import stays, and an import list left empty goes. */
function importedOnce(source: string, changes: string[]): string {
  const seen = new Set<string>();
  return source.replace(IMPORT_LIST, (match, indent: string, type: string | undefined, list: string, quote: string, written: string, newline: string) => {
    const items = itemsOf(list);
    const kept = items.filter((item) => {
      const key = `${item} from ${written}`;
      if (SHARED.has(item) && seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    if (kept.length === items.length) return match;
    changes.push(`${written} imports ${[...SHARED].filter((name) => items.includes(name)).join(', ')} once`);
    return kept.length === 0 ? '' : `${indent}import${type ?? ''} { ${kept.join(', ')} } from ${quote}${written}${quote};${newline}`;
  });
}

/** A hand edit for a mock factory of `old`, a file whose exports now share `target` with another file's. */
function mockHides(call: string, after: string, old: string, target: string): string | undefined {
  const others = (MERGED[target] ?? []).filter((from) => from !== old);
  const factory = after.split(/\n\s*vi\./)[0];
  if (others.length === 0 || !/\bvi\.(?:mock|doMock)/.test(call) || !/^\s*,/.test(factory) || factory.includes('importOriginal')) return undefined;
  return `the mock factory of ~/${old} now replaces ~/${withoutExtension(target)}, which also holds the exports of ~/${others.join(', ~/')}: spread importOriginal() where the test reads them`;
}

/** One file's text with its specifiers, paths and names re-pointed, each recorded as `old -> new`. */
function rewriteSource(source: string, changes: string[], byHand: string[]): string {
  const named = source.replace(NAMED_IMPORT, (match, indent: string, keyword: string, type: string | undefined, list: string, quote: string, written: string) => {
    const names = split.get(aliased(written) ?? '');
    if (!names) return match;
    const byFile = new Map<string, string[]>();
    for (const item of itemsOf(list)) {
      const target = names[importedName(item)] ?? names['*'];
      if (!target) byHand.push(`${importedName(item)} from ${written} has no new file in SPLIT`);
      const specifier = target ? specifierOf(target, written) : written;
      byFile.set(specifier, [...(byFile.get(specifier) ?? []), item]);
    }
    if (byFile.size === 1 && byFile.has(written)) return match;
    changes.push(`${written} -> ${[...byFile.keys()].join(', ')}`);
    return [...byFile].map(([specifier, items]) => `${indent}${keyword}${type ?? ''} { ${items.join(', ')} } from ${quote}${specifier}${quote};`).join('\n');
  });

  const destructured = named.replace(DESTRUCTURED_IMPORT, (match, list: string, call: string, quote: string, written: string) => {
    const names = split.get(aliased(written) ?? '');
    if (!names) return match;
    const targets = new Set(itemsOf(list).map((item) => names[item.split(':')[0].trim()] ?? names['*']));
    const [target] = targets;
    if (targets.size !== 1 || !target) return match;
    const specifier = specifierOf(target, written);
    if (specifier === written) return match;
    changes.push(`${written} -> ${specifier}`);
    return `{${list}}${call}${quote}${specifier}${quote}`;
  });

  const whole = destructured.replace(WHOLE_MODULE, (match, use: string, quote: string, written: string, offset: number) => {
    const names = split.get(aliased(written) ?? '');
    if (!names) return match;
    const leaving = Object.entries(names).filter(([name, target]) => name !== '*' && target !== names['*'] && destructured.includes(name));
    if (names['*'] && leaving.length === 0) {
      const specifier = specifierOf(names['*'], written);
      if (specifier === written) return match;
      changes.push(`${written} -> ${specifier}`);
      const hidden = mockHides(use, destructured.slice(offset + match.length), aliased(written) ?? '', names['*']);
      if (hidden) byHand.push(hidden);
      return use + quote + specifier + quote;
    }
    const reason = `${(use + quote + written + quote).replace(/\s+/g, ' ')}: its exports went to ${[...new Set(Object.values(names))].join(', ')}`;
    if (!byHand.includes(reason)) byHand.push(reason);
    return match;
  });

  const specifiers = whole.replace(SPECIFIER, (match, before: string, quote: string, written: string, offset: number) => {
    const old = aliased(written);
    const target = old && moved.get(old);
    if (!old || !target) return match;
    const specifier = specifierOf(target, written);
    changes.push(`${written} -> ${specifier}`);
    const hidden = mockHides(before, whole.slice(offset + match.length), old, target);
    if (hidden) byHand.push(hidden);
    return before + quote + specifier + quote;
  });

  const paths = specifiers
    .replace(FRONTEND_PATH, (_, old: string) => {
      changes.push(`frontend/src/${old} -> frontend/src/${PATHS[old]}`);
      return `frontend/src/${PATHS[old]}`;
    })
    .replace(BACKTICKED, (_, old: string, extension: string | undefined) => {
      const target = moved.get(old) ?? old;
      changes.push(`~/${old} -> ~/${withoutExtension(target)}`);
      return `\`~/${withoutExtension(target)}${extension ? extensionOf(target) : ''}\``;
    });

  const renamed = Object.keys(NAMES);
  if (renamed.length === 0) return paths;
  const names = paths.replace(new RegExp(`\\b(${renamed.map(escape).join('|')})\\b`, 'g'), (old: string) => {
    changes.push(`${old} -> ${NAMES[old]}`);
    return NAMES[old];
  });
  return importedOnce(names, changes);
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

if (!['inventory', 'rewrite'].includes(mode) || roots.length === 0) {
  console.error('Usage: query-vocabulary.ts <inventory|rewrite> <roots…>');
  process.exit(1);
}

let files = 0;
let total = 0;
let open = 0;
for (const root of roots.filter(existsSync)) {
  for (const file of filesUnder(root)) {
    const before = readFileSync(file, 'utf8');
    const changes: string[] = [];
    const byHand: string[] = [];
    const text = rewriteSource(before, changes, byHand);
    for (const reason of byHand) console.info(`by hand  ${file}: ${reason}`);
    open += byHand.length;
    if (text === before) continue;
    files++;
    total += changes.length;
    console.info(`${file}: ${changes.join(', ')}`);
    if (mode === 'rewrite') writeFileSync(file, text);
  }
}
console.info(`${mode === 'rewrite' ? 'Rewrote' : 'Would rewrite'} ${total} specifier(s) and path(s) in ${files} file(s); ${open} by hand.`);
