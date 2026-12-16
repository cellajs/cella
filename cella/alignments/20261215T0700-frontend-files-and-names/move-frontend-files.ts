// review:reviewed by:flipvanhaaren (2026-12-16, b0c7e2d2)

/**
 * Codemod: frontend files sit in the folder that names their subject, some exports moved to another file, and some
 * names changed.
 *
 * `MOVES` maps an old path under `frontend/src` to its new one, without extension; a key that ends in `/` is a folder.
 * `EXPORTS` maps single exports that left a file: to a path under `frontend/src` (written `~/...`) or to a package.
 * `rewrite` splits an import whose names went to several files, re-points every import, dynamic import and `vi.mock`
 * path and every `frontend/src/...` path in text, and renames whole words: `IDENTIFIERS` everywhere, `IMPORTED_RENAMES`
 * in a file that imports the old name from the old file, and `PROPERTIES`. It then moves the files that still sit at an
 * old path: after an upgrade those are the app's own files in a moved folder. `inventory` lists the same without
 * writing. A second run changes nothing.
 *
 * A `vi.mock` or a dynamic import that names an export which left its file is listed as `by hand`, unless it
 * destructures names that all went to one file. The import order is left to Biome: `pnpm check` sorts and merges what
 * the rewrite added.
 *
 * Usage (from the repo root):
 *   pnpm exec tsx cella/alignments/<id>/move-frontend-files.ts inventory frontend cella
 *   pnpm exec tsx cella/alignments/<id>/move-frontend-files.ts rewrite   frontend cella
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, extname, join, relative } from 'node:path';
import { parseArgs } from 'node:util';

const SRC = 'frontend/src';
const SKIP_DIRS = new Set([
  'node_modules',
  'dist',
  'build',
  'coverage',
  'gen',
  'drizzle',
  'public',
  'alignments',
  '.git',
  '.claude',
  '.scratch',
  '.todos',
]);
const SKIP_FILES = new Set(['CHANGELOG.md', 'routeTree.gen.ts']);
const CODE = new Set(['.ts', '.tsx', '.mts', '.mdx']);
const TEXT = new Set(['.md', '.json', '.jsonc', '.yml', '.yaml', '.mjs', '.css']);

const common = 'modules/common';
const grid = `${common}/data-grid`;
const blocknote = `${common}/blocknote`;

/** Old path under `frontend/src` to new path, without extension. A key that ends in `/` is a folder. */
const MOVES: Record<string, string> = {
  // The shell
  [`${common}/root`]: 'modules/shell/root',
  [`${common}/public-layout`]: 'modules/shell/public-layout',
  [`${common}/reload-prompt`]: 'modules/shell/reload-prompt',
  [`${common}/themer`]: 'modules/shell/themer',
  [`${common}/pull-to-refresh`]: 'modules/shell/pull-to-refresh',
  [`${common}/tests/pull-to-refresh.test`]: 'modules/shell/pull-to-refresh.test',
  [`${common}/with-suspense`]: 'modules/shell/with-suspense',
  [`${common}/app/app-layout`]: 'modules/shell/app-layout',
  [`${common}/app/app-router`]: 'modules/shell/app-router',
  [`${common}/app/route-logic`]: 'modules/shell/route-logic',
  [`${common}/embed/embed-layout`]: 'modules/shell/embed-layout',
  [`${common}/embed/route-logic`]: 'modules/shell/route-logic',
  'hooks/use-cut-text-title': 'modules/shell/use-cut-text-title',
  [`${common}/app/app-footer`]: `${common}/app-footer`,

  // Support chat
  [`${common}/gleap-support`]: `${common}/chat-support/gleap-support`,
  [`${common}/gleap-style.css`]: `${common}/chat-support/gleap-style.css`,
  [`${common}/error-helpers`]: `${common}/chat-support/ask-for-help`,

  // Overlays, their stores and confirms
  [`${common}/overlay-close`]: `${common}/overlay/overlay-close`,
  [`${common}/sheeter/sheet-layer`]: `${common}/overlay/sheet-layer`,
  [`${common}/overlay-providers.test`]: `${common}/overlay/overlay-providers.test`,
  [`${common}/tests/overlay-exit.test`]: `${common}/overlay/overlay-exit.test`,
  'utils/fallback-content-ref': `${common}/overlay/trigger-focus`,
  [`${common}/confirm-form`]: `${common}/confirm/confirm-form`,
  [`${common}/open-confirm`]: `${common}/confirm/open-confirm`,
  [`${common}/popconfirm`]: `${common}/confirm/popconfirm`,
  [`${common}/delete-form`]: `${common}/confirm/delete-form`,
  [`${common}/delete-items`]: `${common}/confirm/delete-items`,
  [`${common}/tile-confirm`]: `${common}/confirm/tile-confirm`,
  [`${common}/dialoger/use-dialoger`]: `${common}/dialoger/dialoger-store`,
  [`${common}/dialoger/use-dialoger.test`]: `${common}/dialoger/dialoger-store.test`,
  [`${common}/dialoger/provider`]: `${common}/dialoger/dialoger`,
  [`${common}/dropdowner/use-dropdowner`]: `${common}/dropdowner/dropdowner-store`,
  [`${common}/dropdowner/use-dropdowner.test`]: `${common}/dropdowner/dropdowner-store.test`,
  [`${common}/dropdowner/provider`]: `${common}/dropdowner/dropdowner`,
  [`${common}/dropdowner/swap-morph`]: `${common}/dropdowner/swap-focus`,
  [`${common}/sheeter/use-sheeter`]: `${common}/sheeter/sheeter-store`,
  [`${common}/sheeter/use-sheeter.test`]: `${common}/sheeter/sheeter-store.test`,
  [`${common}/sheeter/provider`]: `${common}/sheeter/sheeter`,
  [`${common}/spotlighter/use-spotlighter`]: `${common}/spotlighter/spotlighter-store`,
  [`${common}/spotlighter/provider`]: `${common}/spotlighter/spotlighter`,
  [`${common}/close-button`]: 'modules/ui/close-button',
  [`${common}/stories/close-button.stories`]: 'modules/ui/stories/close-button.stories',
  [`${common}/uploader/use-uploader`]: `${common}/uploader/open-uploader`,

  // Search
  [`${common}/search-chips/use-chip-picking`]: `${common}/search/use-search-chips`,
  [`${common}/search-chips/filter-values`]: `${common}/search/filter-group`,
  [`${common}/search-chips/`]: `${common}/search/`,
  [`${common}/search-field`]: `${common}/search/search-field`,
  [`${common}/search-dialog-bar`]: `${common}/search/search-dialog-bar`,
  [`${common}/search-history-group`]: `${common}/search/search-history-group`,
  [`${common}/search-results-skeleton`]: `${common}/search/search-results-skeleton`,
  [`${common}/search-row-icon`]: `${common}/search/search-row-icon`,
  [`${common}/search-spinner`]: `${common}/search/search-spinner`,
  [`${common}/combobox-search-input`]: `${common}/search/combobox-search-input`,
  [`${common}/search-clear-button`]: `${common}/search/search-buttons`,
  [`${common}/form-fields/use-role-search-filter`]: `${common}/search/use-role-search-filter`,
  [`${common}/match-highlight/match-scope`]: `${common}/match-highlight/match-terms`,

  // Files that one module uses, and primitives
  'modules/attachment/file-placeholder': `${common}/file-placeholder`,
  [`${common}/copy-chip`]: 'modules/tenants/copy-chip',
  [`${common}/sheet-tabs`]: 'modules/tenants/sheet-tabs',
  [`${common}/media-thumbnail`]: 'modules/attachment/media-thumbnail',
  [`${common}/icons/element`]: 'modules/marketing/icons/element',
  [`${common}/icons/github`]: 'modules/marketing/icons/github',
  [`${blocknote}/add-files-button`]: 'modules/organization/add-files-button',
  [`${common}/form-fields/select-combobox/country`]: 'modules/organization/select-country',
  [`${common}/form-fields/select-languages`]: 'modules/organization/select-languages',
  [`${common}/form-fields/select-roles`]: 'modules/system/select-roles',
  [`${common}/debug-dropdown`]: `${common}/devtools/debug-dropdown`,
  [`${common}/json-viewer/`]: 'modules/docs/json-viewer/',
  [`${common}/help-text`]: 'modules/ui/help-toggle',
  [`${common}/stories/help-text.stories`]: 'modules/ui/stories/help-toggle.stories',
  'modules/ui/spinner': `${common}/spinner`,

  // lib, utils and query
  'utils/app-update': 'lib/app-update',
  'utils/idle-takeover': 'lib/idle-takeover',
  'utils/idle-takeover.test': 'lib/idle-takeover.test',
  'utils/input-modality': 'lib/input-modality',
  'utils/nav-transition': 'lib/nav-transition',
  'utils/init-favicon-badge': 'lib/init-favicon-badge',
  'utils/text-editing-observer': 'lib/text-editing-observer',
  'utils/text-editing-observer.test': 'lib/text-editing-observer.test',
  'utils/viewport-observer': 'lib/viewport-observer',
  'utils/viewport-observer.test': 'lib/viewport-observer.test',
  'utils/channel-route': 'lib/channel-route',
  'utils/channel-route.test': 'lib/channel-route.test',
  'utils/get-error-info': 'lib/get-error-info',
  'utils/get-error-info.test': 'lib/get-error-info.test',
  'utils/form-error-message': 'lib/form-error-message',
  'utils/form-error-message.test': 'lib/form-error-message.test',
  'utils/resource-error': 'query/writes/resource-error',
  'utils/resource-error.test': 'query/writes/tests/resource-error.test',
  'utils/random-color': `${common}/description/random-color`,
  'utils/rewrite-url-to-slug': 'query/lists/rewrite-url-to-slug',
  'utils/rewrite-url-to-slug.test': 'query/lists/tests/rewrite-url-to-slug.test',
  'utils/strip-foreign-params': 'modules/docs/strip-foreign-params',
  'utils/wait-for': 'utils/waits',
  'utils/date-mini': 'utils/format-date',
  'utils/date-short': 'utils/format-date',
  'utils/date-full': 'utils/format-date',
  'lib/oauth-interaction': 'modules/auth/oauth-interaction',
  'lib/export.test': `${common}/data-table/tests/export-csv.test`,

  // hooks
  'hooks/scroll-spy-store': 'hooks/scroll-spy',
  'hooks/use-stuck': 'modules/ui/use-stuck',
  'hooks/use-close-on-escape': 'modules/ui/use-close-on-escape',
  'hooks/use-auto-resize': 'modules/ui/use-auto-resize',
  'hooks/use-first-time-hint': 'modules/navigation/floating-nav/use-first-time-hint',
  'hooks/use-scrolled-past': 'modules/navigation/floating-nav/use-scrolled-past',
  'hooks/use-prerender': 'modules/docs/use-prerender',
  'hooks/use-has-scrolled': `${common}/use-has-scrolled`,
  'hooks/use-more-contrast': `${common}/use-more-contrast`,
  'hooks/use-downloader': `${common}/use-downloader`,
  'hooks/use-downloader.test': `${common}/use-downloader.test`,
  'hooks/use-copy-to-clipboard': `${common}/use-copy-to-clipboard`,
  'modules/ui/ui-store': `${common}/ui-store`,

  // Forms
  [`${common}/form-draft/`]: `${common}/form/`,
  'utils/form-on-invalid': `${common}/form/form-on-invalid`,
  'utils/form-on-invalid.test': `${common}/form/form-on-invalid.test`,
  [`${common}/form-fields/input`]: `${common}/form-fields/input-form-field`,
  [`${common}/form-fields/select`]: `${common}/form-fields/select-form-field`,
  [`${common}/form-fields/avatar`]: `${common}/form-fields/avatar-form-field`,
  [`${common}/form-fields/blocknote`]: `${common}/form-fields/blocknote-form-field`,
  [`${common}/form-fields/lazy-blocknote`]: `${common}/form-fields/lazy-blocknote-form-field`,
  [`${common}/form-fields/slug`]: `${common}/form-fields/slug-form-field`,
  [`${common}/form-fields/slug.test`]: `${common}/form-fields/slug-form-field.test`,

  // Tables and the grid
  [`${common}/data-table/use-infinite-rows`]: 'query/lists/use-infinite-rows',
  [`${common}/data-table/sort-columns`]: `${common}/data-table/order-by-sort`,
  [`${common}/data-table/checkbox-column`]: `${grid}/checkbox-column`,
  [`${common}/data-table/use-table-tooltip`]: `${common}/data-table/grid-tooltip`,
  [`${grid}/cell-renderers/render-expand-toggle`]: `${common}/data-table/tree/render-expand-toggle`,
  [`${grid}/cell-renderers/render-input`]: `${grid}/edit-cell-input`,
  [`${grid}/utils/render-measuring-cells`]: `${grid}/measuring-cells`,

  // The editor
  [`${blocknote}/custom-file-panel/`]: `${blocknote}/uploads/`,
  [`${blocknote}/custom-elements/media/media-uploads-extension`]: `${blocknote}/uploads/media-uploads-extension`,
  [`${blocknote}/custom-formatting-toolbar/`]: `${blocknote}/menus/`,
  [`${blocknote}/custom-slash-menu/`]: `${blocknote}/menus/`,
  [`${blocknote}/custom-elements/link-card/link-card-paste-extension`]: `${blocknote}/custom-elements/link-card/link-card-paste`,
  [`${blocknote}/hooks/use-editor-keyboard`]: `${blocknote}/helpers/editor-keys`,

  // Descriptions and Yjs
  [`${common}/description/yjs-owned-fields`]: `${common}/description/description-columns`,
  [`${common}/description/description-derivation`]: `${common}/description/description-columns`,
  [`${common}/description/tests/description-derivation.test`]: `${common}/description/tests/description-columns.test`,
  [`${common}/yjs/unsaveable-notices`]: `${common}/yjs/parked-edits`,
  [`${common}/yjs/tests/unsaveable-notices.test`]: `${common}/yjs/tests/parked-edits.test`,
  [`${common}/yjs/yjs-tab-channel`]: `${common}/yjs/tab-channel`,
  [`${common}/yjs/tests/yjs-tab-channel.test`]: `${common}/yjs/tests/tab-channel.test`,
  [`${common}/yjs/yjs-http`]: `${common}/yjs/http-transport`,
  [`${common}/yjs/yjs-connections`]: `${common}/yjs/use-yjs-connection`,
  [`${common}/yjs/yjs-store`]: `${common}/yjs/stored-docs`,
};

const named = (path: string, names: string[]): Record<string, string> => Object.fromEntries(names.map((name) => [name, path]));

const gridTypes = ['ActiveModes', 'CellRendererProps', 'Column', 'ColumnMergeRule', 'ColumnOrColumnGroup', 'ColumnWidths', 'GridMode'];
const gridRenderTypes = ['RenderCellProps', 'RenderHeaderCellProps', 'RenderRowProps', 'SortColumn'];

const gridRenderers = {
  ...named(`~/${grid}/cell-renderers/render-checkbox`, ['RenderCheckbox']),
  ...named(`~/${grid}/cell-renderers/render-enum-select`, ['enumSelectEditorOptions', 'RenderEnumSelect']),
  ...named(`~/${grid}/cell-renderers/render-value`, ['renderValue']),
  ...named(`~/${common}/data-table/tree/render-expand-toggle`, ['RenderExpandToggle']),
  ...named(`~/${grid}/edit-cell-input`, ['EditCellInput']),
  ...named(`~/${grid}/utils/dom-utils`, ['liveCellRef']),
};

const gridHooks = Object.fromEntries(
  [
    'calculated-columns',
    'column-widths',
    'drag-auto-scroll',
    'grid-dimensions',
    'measured-row-heights',
    'near-end',
    'roving-tab-index',
    'viewport-rows',
  ].map((hook) => [`use${hook.replace(/(^|-)(\w)/g, (_, _dash, letter: string) => letter.toUpperCase())}`, `~/${grid}/hooks/use-${hook}`]),
);

const gridUtils = {
  ...named(`~/${grid}/hooks/use-column-widths`, ['clampColumnWidth']),
  ...named(`~/${grid}/measuring-cells`, ['renderMeasuringCells', 'measureAllColumnWidths']),
  ...named(`~/${grid}/utils/cell-value`, ['cellValue']),
  ...named(`~/${grid}/utils/keyboard-utils`, ['isCtrlKeyHeldDown', 'isDefaultCellInput']),
  ...named(`~/${grid}/utils/merge-utils`, ['resolveModeOverrides', 'getMergedHeaderPadding', 'resolveMergeRule', 'warnInvalidMergeRule']),
  ...named(`~/${grid}/utils/selected-cell-utils`, ['isCellEditableUtil', 'getNextSelectedCellPosition', 'canExitGrid']),
  ...named(`~/${grid}/utils/style-utils`, ['getCellStyle', 'bodyCellFocusRing', 'headerCellFocusRing', 'getCellClassname']),
  ...named(`~/${grid}/utils/wrap-text-utils`, ['resolveWrapTextLines', 'estimateWrappedLines', 'computeWrapTextRowHeight', 'hasWrapTextColumns']),
};

const yjs = `~/${common}/yjs`;

/** Old file to the new home of each export that left it: `~/<path under frontend/src>` or a package. */
const EXPORTS: Record<string, Record<string, string>> = {
  // A barrel goes: each name comes from its own file.
  [grid]: {
    ...named(`~/${grid}/data-grid`, ['DataGrid', 'DataGridProps']),
    ...named(`~/${grid}/types`, [...gridTypes, ...gridRenderTypes]),
    ...gridRenderers,
  },
  [`${grid}/cell-renderers`]: gridRenderers,
  [`${grid}/cell-renderers/render-external-editor`]: named(`~/${grid}/utils/dom-utils`, ['liveCellRef']),
  [`${grid}/hooks`]: gridHooks,
  [`${grid}/hooks/use-column-widths`]: named(`~/${grid}/measuring-cells`, ['measureAllColumnWidths']),
  [`${grid}/utils/grid-utils`]: gridUtils,
  [`${grid}/utils/style-utils`]: named('~/utils/cn', ['cn']),
  [`${common}/data-table/types`]: named(`~/${common}/form/types`, ['CallbackArgs']),

  // Overlays
  [`${common}/overlay-store-helpers`]: {
    ...named(`~/${common}/overlay/trigger-focus`, ['TriggerRef', 'blurAndStashTrigger', 'touchInitialFocus', 'finalFocusFor']),
    ...named(`~/${common}/overlay/store-helpers`, ['OverlayCloseDetails', 'updateById', 'useOnPathChange']),
  },
  [`${common}/dialoger/use-dialoger`]: named(`~/${common}/overlay/trigger-focus`, ['TriggerRef']),
  [`${common}/sheeter/use-sheeter`]: named(`~/${common}/overlay/trigger-focus`, ['TriggerRef']),
  [`${common}/dropdowner/drawer`]: named(`~/${common}/overlay/overlay-close`, ['useInDropdownerDrawer']),
  [`${common}/expandable-tile`]: named(`~/${common}/status-dot`, ['TileTone']),
  [`${common}/uploader/helpers/uppy-helpers`]: named(`~/${common}/uploader/helpers/image-editor-options`, ['isImageTemplate']),
  [`${common}/resizable-panels/resizable-panels`]: named(`~/${common}/resizable-panels/panel-group`, ['panelGlideDuration']),

  // Pages, forms and the editor
  [`${common}/page/tab-nav`]: named(`~/${common}/page/tab-routes`, [
    'PageTab',
    'NavTabOptions',
    'guardNavTabs',
    'resolveChannelTabs',
    'channelTabsInMenu',
    'getNavTabCandidates',
    'getTabsRouteId',
    'hostsDataTabs',
    'navTabRedirectTarget',
    'useNavTabRedirect',
  ]),
  'modules/ui/field': {
    ...named('~/modules/ui/form', ['FormField', 'FormItem', 'FormLabel', 'FormControl', 'FormMessage', 'RequiredMark']),
    Form: 'react-hook-form',
  },
  [`${common}/search-params-schemas`]: {
    thumbnailSearchSchema: '~/modules/marketing/search-params-schemas',
    userSheetSearchSchema: '~/modules/user/search-params-schemas',
  },
  'modules/navigation/menu-sheet/section': named('~/modules/navigation/types', ['MenuSectionOptions']),
  [`${blocknote}/custom-file-panel/file-insertion`]: {
    ...named(`~/${blocknote}/uploads/file-blocks`, [
      'AttachmentMedia',
      'isAttachmentMedia',
      'FileBlockProps',
      'attachmentBlockProps',
      'writeFileBlocks',
      'addFileBlocks',
    ]),
    ...named(`~/${blocknote}/uploads/file-facts`, ['readFileFacts']),
    ...named(`~/${blocknote}/uploads/settled-document`, ['settledDocument', 'waitingFallbackIds', 'settleUploads']),
    ...named(`~/${blocknote}/uploads/insert-files`, ['insertFiles']),
  },
  [`${blocknote}/helpers/text-file`]: named(`~/${blocknote}/helpers/text-blocks`, [
    'formattedTextFile',
    'pastedFile',
    'codeBlockHtml',
    'markdownBlocks',
    'plainBlocks',
    'blocksForPaste',
    'putInLimits',
    'withinPutInLimits',
    'putInBlocks',
    'blocksForText',
    'nameFromContent',
  ]),
  [`${blocknote}/helpers/pasted-text`]: named(`~/${blocknote}/helpers/text-file`, ['excerptLength']),

  // Yjs: what did not go to the file `MOVES` names
  [`${common}/yjs/yjs-connections`]: {
    ...named(`${yjs}/connection-state`, [
      'YjsConnection',
      'handshakeProof',
      'applyRemoteUpdate',
      'createPending',
      'findConnection',
      'UnstoredYDoc',
      'watchUnstoredYDocs',
    ]),
    ...named(`${yjs}/connection`, ['resumeConnection']),
    ...named(`${yjs}/document-hold`, ['DocumentHold']),
  },
  [`${common}/yjs/yjs-store`]: {
    ...named(`${yjs}/boot`, ['isYjsEnabled', 'startYjsStore']),
    ...named(`${yjs}/store-writer`, ['storageOrigin', 'AppliedRows', 'StoreProof', 'YDocWriter', 'createYDocWriter']),
  },

  // lib and utils
  'lib/export': {
    downloadFile: '~/utils/download-file',
    exportToCsv: `~/${common}/data-table/export-csv`,
    exportDate: '~/utils/format-date',
  },
  'lib/monitoring': named('~/lib/tracing', ['reportHandledError']),
  'lib/reported-budgets': named('shared/sync/sync-pace', ['userReadShare']),
  'query/sync/tab-coordinator': named('~/query/sync/tab-coordinator-store', ['tabCoordinatorStore', 'isLeader']),
  'utils/wait-for': named('shared/utils/sleep', ['waitFor']),
};

/** Names renamed wherever they occur as a whole word: each is unique, and its calls keep their shape. */
const IDENTIFIERS: Record<string, string> = {
  useSortColumns: 'orderBySort',
  useTableBarFilters: 'tableBarFilters',
  onEditorNavigation: 'tabLeavesEditor',
  MatchScope: 'MatchTerms',
  useMatchScope: 'useMatchTerms',
  PlacementGrant: 'PlacementAction',
  ResolveRowHomeOptions: 'PlacementListOptions',
  loadChannelTabGrants: 'loadChannelTabActions',
  channelTabGrants: 'channelTabActions',
  fallbackContentRef: 'lastTriggerRef',
  useInDropdownerDrawer: 'useInDrawer',
  usePanelCollapse: 'useBoardPanel',
  preloadableNamed: 'lazyNamed',
  reportCriticalError: 'reportHandledError',
  withoutRecentSearch: 'withoutRecentEntry',
  CommonBlockNoteProps: 'EditorProps',
  UnsaveableReason: 'ParkReason',
  UnsaveableYDocRecord: 'ParkedYDocRecord',
  parkUnsaveable: 'parkEdits',
  showUnsaveableNotice: 'showParkedNotice',
  startYjsStore: 'startYjs',
};

/** Props renamed where the code beside them shows whose they are. */
const PROPERTIES: { pattern: RegExp; replacement: string; label: string }[] = [
  {
    pattern: /(?<![\w$])grants: (await )?(loadChannelTab|channelTab)(Grants|Actions)\(/g,
    replacement: 'allowedActions: $1$2$3(',
    label: 'grants: => allowedActions:',
  },
  {
    pattern: /(<(?:PageTabNav|LocalTabNav)\b[^>]*?)title=\{(\w+)\.name\}\s+avatar=\{\2\}/g,
    replacement: '$1header={{ entity: $2 }}',
    label: 'title={x.name} avatar={x} => header={{ entity: x }}',
  },
];

/** Names renamed only in a file that imports them from the old file: elsewhere the name means something else. */
const IMPORTED_RENAMES: Record<string, Record<string, string>> = {
  [grid]: { ColumnOrColumnGroup: 'Column' },
  [`${grid}/types`]: { ColumnOrColumnGroup: 'Column' },
  [`${common}/data-table/types`]: { ColumnOrColumnGroup: 'TableColumn' },
  [`${common}/expandable-tile`]: { TileTone: 'StatusDotVariant' },
  'modules/ui/field': { Form: 'FormProvider' },
  'lib/export': { exportDate: 'dateStamp' },
  'utils/wait-for': { waitFor: 'sleep' },
};

const fileMoves = new Map(Object.entries(MOVES).filter(([from]) => !from.endsWith('/')));
const folderMoves = Object.entries(MOVES).filter(([from]) => from.endsWith('/'));

/** The new path of a path under `frontend/src` without a script extension, or `undefined` where it stays. */
function movedPath(path: string): string | undefined {
  const exact = fileMoves.get(path);
  if (exact) return exact;
  const folder = folderMoves.find(([from]) => path.startsWith(from) || path === from.slice(0, -1));
  return folder && (path === folder[0].slice(0, -1) ? folder[1].slice(0, -1) : folder[1] + path.slice(folder[0].length));
}

const withoutScriptExtension = (path: string) => path.replace(/\.(tsx?|mts)$/, '');

/** A specifier as a path under `frontend/src`, or `undefined` for a package or a file outside it. */
function sourcePath(specifier: string, file: string): string | undefined {
  if (specifier.startsWith('~/')) return withoutScriptExtension(specifier.slice(2));
  if (!/^\.\.?\//.test(specifier)) return undefined;
  const path = relative(SRC, join(dirname(file), specifier));
  return path.startsWith('..') ? undefined : withoutScriptExtension(path);
}

const importStatement = /^(import|export)( type)? \{([^}]*)\} from (['"])([^'"\n]+)\4;?\n/gm;
const importedName = (part: string) =>
  part
    .trim()
    .replace(/^type /, '')
    .split(/\s+as\s+/)[0];
const wholeWord = (name: string) => new RegExp(`(?<![\\w$])${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w$])`, 'g');

/** The text of the call that opens at `start`, to its closing parenthesis. */
function callText(text: string, start: number): string {
  let depth = 0;
  for (let index = text.indexOf('(', start); index < text.length; index++) {
    if (text[index] === '(') depth++;
    else if (text[index] === ')' && --depth === 0) return text.slice(start, index + 1);
  }
  return text.slice(start);
}

/** The text of a script with its specifiers re-pointed and its names renamed, what was found, and what is left by hand. */
function rewriteScript(text: string, file: string): { text: string; found: string[]; byHand: string[] } {
  const found: string[] = [];
  const byHand: string[] = [];
  const ownPath = relative(SRC, file);
  const isInSrc = !ownPath.startsWith('..');
  const ownStem = withoutScriptExtension(ownPath);
  const newOwnPath = isInSrc ? (movedPath(ownStem) ?? ownStem) : ownStem;

  // Renames that hold only where the old file supplies the name, read before any import moves.
  const renames: Record<string, string> = { ...IDENTIFIERS };
  for (const [, , , names, , specifier] of text.matchAll(importStatement)) {
    const from = sourcePath(specifier, file);
    const scoped = from === undefined ? undefined : IMPORTED_RENAMES[from];
    if (!scoped) continue;
    for (const part of names.split(',')) {
      const name = importedName(part);
      if (scoped[name]) renames[name] = scoped[name];
    }
  }

  // A destructured dynamic import whose names all went to one file follows them.
  let next = text.replace(
    /(\{([^{}]*)\}\s*=\s*await import\(\s*)(['"])([^'"\n]+)\3/g,
    (whole, head: string, names: string, quote: string, specifier: string) => {
      const targets = EXPORTS[sourcePath(specifier, file) ?? ''];
      const homes = new Set(names.split(',').flatMap((part) => (part.trim() ? [targets?.[part.split(':')[0].trim()]] : [])));
      const [home] = homes;
      if (homes.size !== 1 || !home) return whole;
      found.push(`${specifier} -> ${home}`);
      return `${head}${quote}${home}${quote}`;
    },
  );

  // A mock or a dynamic import names its exports away from the specifier: it is listed when the file is gone or names
  // an export that left it, within the mock's call or the import's line.
  for (const match of next.matchAll(/(vi\.(?:do)?[mM]ock|import)\(\s*(['"])([^'"\n]+)\2/g)) {
    const [, call, , specifier] = match;
    const from = sourcePath(specifier, file);
    const targets = from === undefined ? undefined : EXPORTS[from];
    if (!from || !targets) continue;
    const lineStart = next.lastIndexOf('\n', match.index) + 1;
    const span = call === 'import' ? next.slice(lineStart, next.indexOf('\n', match.index)) : callText(next, match.index);
    const named = Object.keys(targets).filter((name) => wholeWord(name).test(span));
    const isGone =
      !movedPath(from) &&
      !['.ts', '.tsx'].some((extension) => existsSync(join(SRC, `${from}${extension}`)) || existsSync(join(SRC, from, `index${extension}`)));
    if (isGone || named.length) byHand.push(`${call}('${specifier}'): ${isGone ? 'its file is gone' : `${named.join(', ')} moved`}`);
  }

  // Single exports first, by their old file: a statement splits into one per new file.
  next = next.replace(importStatement, (whole, keyword: string, type: string | undefined, names: string, quote: string, specifier: string) => {
    const from = sourcePath(specifier, file);
    const targets = from === undefined ? undefined : EXPORTS[from];
    if (!targets) return whole;
    const kept: string[] = [];
    const moved = new Map<string, string[]>();
    for (const part of names.split(',')) {
      const name = part.trim();
      if (!name) continue;
      const target = targets[importedName(name)];
      if (target) moved.set(target, [...(moved.get(target) ?? []), name]);
      else kept.push(name);
    }
    if (moved.size === 0) return whole;
    const line = (list: string[], path: string) => `${keyword}${type ?? ''} { ${list.join(', ')} } from ${quote}${path}${quote};\n`;
    for (const [target, list] of moved) found.push(`${list.map(importedName).join(', ')} -> ${target}`);
    return (kept.length ? line(kept, specifier) : '') + [...moved].map(([target, list]) => line(list, target)).join('');
  });

  next = next.replace(/(['"])((?:~|\.\.?)\/[^'"\n]*)\1/g, (whole, quote: string, specifier: string) => {
    const from = sourcePath(specifier, file);
    if (from === undefined) return whole;
    const to = movedPath(from);
    if (to) {
      found.push(`${specifier} -> ~/${to}`);
      return `${quote}~/${to}${quote}`;
    }
    // A relative import from a file that moves: it keeps its form where the two still sit the same way.
    if (specifier.startsWith('~/') || !isInSrc || newOwnPath === ownStem) return whole;
    if (relative(dirname(newOwnPath), from) === relative(dirname(ownStem), from)) return whole;
    found.push(`${specifier} -> ~/${from}`);
    return `${quote}~/${from}${quote}`;
  });

  for (const { pattern, replacement, label } of PROPERTIES) {
    const renamed = next.replace(pattern, replacement);
    if (renamed !== next) found.push(label);
    next = renamed;
  }
  for (const [old, name] of Object.entries(renames)) {
    const renamed = next.replace(wholeWord(old), name);
    if (renamed === next) continue;
    found.push(`${old} => ${name}`);
    next = renamed;
  }

  // A rename can leave one name twice in a statement: `{ lazyNamed, preloadableNamed }`.
  next = next.replace(importStatement, (whole, keyword: string, type: string | undefined, names: string, quote: string, specifier: string) => {
    const parts = names
      .split(',')
      .map((part) => part.trim())
      .filter(Boolean);
    const unique = [...new Set(parts)];
    return unique.length === parts.length ? whole : `${keyword}${type ?? ''} { ${unique.join(', ')} } from ${quote}${specifier}${quote};\n`;
  });

  return { text: next, found, byHand };
}

/** The text with each `frontend/src/<old path>` in it re-pointed. */
function rewriteMentions(text: string): { text: string; found: string[] } {
  const found: string[] = [];
  const next = text.replace(/frontend\/src\/([\w@$.\-/]+)/g, (whole, path: string) => {
    const extension = /\.(tsx?|mts|css)(?=$|\W)/.exec(path)?.[0] ?? '';
    const stem = extension && extension !== '.css' ? path.slice(0, path.lastIndexOf(extension)) : path;
    const to = movedPath(stem);
    if (!to) return whole;
    found.push(`${whole} -> ${to}`);
    return `frontend/src/${to}${path.slice(stem.length)}`;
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
    } else if ((CODE.has(extname(entry.name)) || TEXT.has(extname(entry.name))) && !SKIP_FILES.has(entry.name)) {
      yield join(path, entry.name);
    }
  }
}

const { positionals } = parseArgs({ allowPositionals: true });
const [mode = 'inventory', ...roots] = positionals;
if (mode !== 'inventory' && mode !== 'rewrite') throw new Error(`Unknown mode "${mode}": use inventory or rewrite`);

let changed = 0;
const moves: { from: string; to: string }[] = [];
for (const root of roots.filter(existsSync)) {
  for (const file of filesUnder(root)) {
    const before = readFileSync(file, 'utf8');
    const script = CODE.has(extname(file)) ? rewriteScript(before, file) : { text: before, found: [], byHand: [] };
    const { text, found } = rewriteMentions(script.text);
    for (const line of script.byHand) console.info(`by hand: ${file}: ${line}`);
    if (text !== before) {
      changed++;
      console.info(`${file}: ${[...new Set([...script.found, ...found])].join('; ')}`);
      if (mode === 'rewrite') writeFileSync(file, text);
    }

    const path = relative(SRC, file);
    if (path.startsWith('..')) continue;
    const stem = withoutScriptExtension(path);
    const to = movedPath(stem) ?? movedPath(path);
    if (to) moves.push({ from: file, to: join(SRC, to + (movedPath(stem) ? path.slice(stem.length) : '')) });
  }
}

for (const { from, to } of moves) {
  if (existsSync(to)) {
    console.info(`by hand: ${from} and ${to} both exist`);
    continue;
  }
  console.info(`${from} => ${to}`);
  if (mode !== 'rewrite') continue;
  mkdirSync(dirname(to), { recursive: true });
  renameSync(from, to);
  // Removes a folder the move emptied, and its parents that held nothing else.
  for (let folder = dirname(from); folder.startsWith(SRC) && readdirSync(folder).length === 0; folder = dirname(folder)) rmdirSync(folder);
}
console.info(`${mode}: ${changed} files rewritten, ${moves.length} files to move`);
