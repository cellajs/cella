// review:unreviewed

/**
 * Codemod: renames the exports that were named after a mark or a marker, and the import paths of the four files that
 * moved with them.
 *
 * `PATHS` maps an old module specifier to its new one. `EXPORTS` maps an old export to its new name and the module it
 * comes from. A name is renamed as a whole word in a file that names its module, in an import, a dynamic import or a
 * `vi.mock`. A file that holds the word without the module is listed as `by hand`. `inventory` lists the same without
 * writing, and a second run changes nothing.
 *
 * Usage (from the repo root):
 *   pnpm exec tsx cella/alignments/<id>/rename-marks.ts inventory frontend/src backend cdc
 *   pnpm exec tsx cella/alignments/<id>/rename-marks.ts rewrite   frontend/src backend cdc
 */

import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import { parseArgs } from 'node:util';

const SKIP_DIRS = new Set(['node_modules', 'dist', 'build', 'coverage', 'gen', 'drizzle', 'alignments']);
const CODE = new Set(['.ts', '.tsx', '.mts', '.mdx']);

const PATHS: Record<string, string> = {
  '~/modules/seen/seen-mark': '~/modules/seen/seen-observer',
  '~/modules/share/share-mark': '~/modules/share/share-status-label',
  '~/modules/navigation/offline-mark': '~/modules/navigation/offline-status',
  '~/modules/navigation/use-offline-mark': '~/modules/navigation/use-offline-shown',
  '#/modules/tenants/operations/mark-tenant-deleted': '#/modules/tenants/operations/soft-delete-tenant',
};

/** Old export to its new name and the module it comes from, at its new path. */
const EXPORTS: Record<string, [name: string, module: string]> = {
  writeKeepingMark: ['writeKeepingInvalidated', '~/query/lists/cache-mutations'],
  cancelKeepingMark: ['cancelKeepingInvalidated', '~/query/lists/cache-mutations'],
  markView: ['invalidateView', '~/query/sync/sync-cursor'],
  markDetailStale: ['invalidateDetail', '~/query/sync/cache-ops'],
  markReleaseStale: ['setReleaseStale', '~/query/stale-release'],
  SeenMark: ['SeenObserver', '~/modules/seen/seen-observer'],
  ShareMark: ['ShareStatusLabel', '~/modules/share/share-status-label'],
  ShareMarkFields: ['ShareFields', '~/modules/share/share-status'],
  shareMarkKeys: ['shareFieldKeys', '~/modules/share/share-status'],
  OfflineNavMark: ['OfflineBadge', '~/modules/navigation/offline-status'],
  useOfflineMark: ['useOfflineShown', '~/modules/navigation/use-offline-shown'],
  RequiredMark: ['RequiredAsterisk', '~/modules/ui/form'],
  markPendingUpload: ['addPendingUpload', '~/modules/attachment/helpers/pending-uploads'],
  markUploadsStored: ['recordUploadsStored', '~/modules/common/uploader/helpers/offline-files'],
  markUploadsFailed: ['recordUploadsFailed', '~/modules/common/uploader/helpers/offline-files'],
  markFileGroups: ['decorateFileGroups', '~/modules/common/blocknote/custom-elements/media/file-groups'],
  markEmailProven: ['recordEmailProof', '#/modules/user/operations/email-proof'],
  markTenantDeleted: ['softDeleteTenant', '#/modules/tenants/operations/soft-delete-tenant'],
  markContextOpened: ['noteContextOpened', '#/db/write-transaction'],
  markFieldOperations: ['registerFieldOperations', '#/core/openapi-validation'],
  syncBulkMarkersTable: ['syncBulkWritesTable', '#/modules/entities/sync-state-db'],
};

const filesBelow = (root: string): string[] =>
  readdirSync(root, { withFileTypes: true }).flatMap((entry) => {
    const path = join(root, entry.name);
    if (entry.isDirectory()) return SKIP_DIRS.has(entry.name) ? [] : filesBelow(path);
    return CODE.has(extname(entry.name)) ? [path] : [];
  });

const namesModule = (source: string, module: string) => source.includes(`'${module}'`) || source.includes(`"${module}"`);

const { positionals } = parseArgs({ allowPositionals: true });
const [mode, ...roots] = positionals;
if ((mode !== 'inventory' && mode !== 'rewrite') || !roots.length) {
  console.error('Usage: rename-marks.ts <inventory|rewrite> <roots…>');
  process.exit(1);
}

let changed = 0;
for (const file of roots.flatMap(filesBelow)) {
  const source = readFileSync(file, 'utf8');
  const found: string[] = [];
  const byHand: string[] = [];
  let result = source;

  for (const [from, to] of Object.entries(PATHS)) {
    if (!namesModule(result, from)) continue;
    result = result.replaceAll(`'${from}'`, `'${to}'`).replaceAll(`"${from}"`, `"${to}"`);
    found.push(from);
  }
  for (const [from, [to, module]] of Object.entries(EXPORTS)) {
    const word = new RegExp(`\\b${from}\\b`, 'g');
    if (!word.test(result)) continue;
    if (!namesModule(result, module)) {
      byHand.push(from);
      continue;
    }
    result = result.replace(word, to);
    found.push(from);
  }

  if (byHand.length) console.info(`by hand  ${file}: ${byHand.join(', ')}`);
  if (result === source) continue;
  changed += 1;
  console.info(`${mode === 'rewrite' ? 'rewrote ' : 'would   '} ${file}: ${found.join(', ')}`);
  if (mode === 'rewrite') writeFileSync(file, result);
}
console.info(`${changed} files ${mode === 'rewrite' ? 'rewritten' : 'to rewrite'}`);
