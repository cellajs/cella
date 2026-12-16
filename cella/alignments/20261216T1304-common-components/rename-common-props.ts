// review:reviewed by:flipvanhaaren (2026-12-16, f2f7afa7)

/**
 * Codemod: look-alike components in `modules/common` take the same prop names, and some files and exports are renamed.
 *
 * `rewrite` renames props inside the opening tag of the elements in `PROPS`, whole words in `IDENTIFIERS`, import paths
 * in `PATHS`, and the calls in `CALLS`. `inventory` lists the same without writing. A second run changes nothing.
 *
 * A `c:` key that becomes translated text (`TRANSLATED`) is written as `t('c:key')`: the type check names a file where
 * no `t` is in scope.
 *
 * Usage (from the repo root):
 *   pnpm exec tsx cella/alignments/<id>/rename-common-props.ts inventory frontend
 *   pnpm exec tsx cella/alignments/<id>/rename-common-props.ts rewrite   frontend
 */

import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import { parseArgs } from 'node:util';

const SKIP_DIRS = new Set(['node_modules', 'dist', 'build', 'coverage', 'gen', 'public', 'alignments', '.git', '.claude', '.scratch', '.todos']);
const SCANNED = new Set(['.ts', '.tsx', '.mdx']);

/** Element to its renamed props. */
const PROPS: Record<string, Record<string, string>> = {
  ToolCard: { label: 'title' },
  SimpleHeader: { heading: 'title' },
  TableBarShell: { label: 'resource' },
  TableCount: { label: 'resource' },
  EntityGridBar: { label: 'resource' },
  BaseEntityGrid: { label: 'resource' },
  DeleteForm: { onDelete: 'onConfirm', pending: 'loading' },
  ConfirmForm: { pending: 'loading' },
  TileConfirm: { question: 'title' },
  TabNavItem: { active: 'isActive' },
  ExpandToggle: { expanded: 'isExpanded' },
  RenderExpandToggle: { expanded: 'isExpanded' },
};

/** Element to the prop that takes translated text where it took a key. */
const TRANSLATED: Record<string, string> = { TableBarButton: 'label', ConfirmForm: 'cancelLabel' };

const IDENTIFIERS: Record<string, string> = {
  contactFormHandler: 'openContactDialog',
  startSearchAction: 'openAppSearch',
  SelectParentFormField: 'ParentFormField',
  UploadData: 'UploadOptions',
  FocusView: 'FocusViewToggle',
  RenderExpandToggle: 'ExpandToggle',
  tileTones: 'variantTextClasses',
};

/** The end of an import path, up to its quote. */
const PATHS: Record<string, string> = {
  'common/contact-form/contact-form-handler': 'common/contact-form/open-contact-dialog',
  'navigation/start-search-action': 'navigation/open-app-search',
  'select-combobox/parent': 'select-combobox/parent-form-field',
  'select-combobox/timezone': 'select-combobox/timezone-form-field',
  'tree/render-expand-toggle': 'tree/expand-toggle',
  'common/row-expand-toggle': 'common/expand-row',
};

const CALLS: [RegExp, string][] = [
  [/\bdropdowner\.getState\(\)\.remove\(\)/g, 'dropdowner.getState().removeAll()'],
  [/\bstatus=\{\{ tone:/g, 'status={{ variant:'],
  // An import that takes other names too is split by hand
  [/import \{ ComboboxFormField \} from (['"])([^'"]*)\/combobox-select\1/g, 'import { ComboboxFormField } from $1$2/combobox-form-field$1'],
  [
    /import \{ TableBarActionButton \} from (['"])([^'"]*)\/table-bar-shell\1/g,
    'import { TableBarActionButton } from $1$2/table-bar-action-button$1',
  ],
  [
    /import (type \{ TableBarAction \}|\{ type TableBarAction \}) from (['"])([^'"]*)\/table-bar-shell\2/g,
    'import $1 from $2$3/table-bar-action-button$2',
  ],
];

/** The index after the `>` that ends the opening tag at `start`; strings and braces may hold one of their own. */
function endOfTag(text: string, start: number): number {
  let depth = 0;
  let quote = '';
  for (let i = start; i < text.length; i++) {
    const char = text[i];
    if (quote) {
      if (char === quote && text[i - 1] !== '\\') quote = '';
    } else if (char === '"' || char === '`' || (char === "'" && depth > 0)) {
      quote = char;
    } else if (char === '{') {
      depth++;
    } else if (char === '}') {
      depth--;
    } else if (char === '>' && depth === 0) {
      return i + 1;
    }
  }
  return text.length;
}

/** The tag with the props renamed that sit on the element itself, not on one inside its braces. */
function renameInTag(tag: string, element: string, found: string[]): string {
  const props = PROPS[element] ?? {};
  const translated = TRANSLATED[element];
  let depth = 0;
  let result = '';
  for (let i = 0; i < tag.length; ) {
    const prop = depth === 0 && /\s/.test(tag[i - 1] ?? '') ? /^(\w+)(?==|\s|\/|>)/.exec(tag.slice(i))?.[1] : undefined;
    if (prop !== undefined) {
      const key = prop === translated ? /^="(c:[^"]+)"/.exec(tag.slice(i + prop.length)) : null;
      const name = Object.hasOwn(props, prop) ? props[prop] : prop;
      if (key || name !== prop) found.push(`${element} ${prop}`);
      result += key ? `${prop}={t('${key[1]}')}` : name;
      i += prop.length + (key?.[0].length ?? 0);
      continue;
    }
    if (tag[i] === '{') depth++;
    if (tag[i] === '}') depth--;
    result += tag[i++];
  }
  return result;
}

/** The text with the renames applied, and what was found. */
function rename(text: string): { text: string; found: string[] } {
  const found: string[] = [];

  const elements = [...new Set([...Object.keys(PROPS), ...Object.keys(TRANSLATED)])];
  const opening = new RegExp(`<(${elements.join('|')})(?=[\\s/>])`, 'g');
  let next = text;
  // From the last to the first, since a prop can hold another of these elements
  for (const { index, 1: element } of [...text.matchAll(opening)].reverse()) {
    const end = endOfTag(next, index);
    next = next.slice(0, index) + renameInTag(next.slice(index, end), element, found) + next.slice(end);
  }

  for (const [old, path] of Object.entries(PATHS)) {
    next = next.replace(new RegExp(`${old}(?=['"])`, 'g'), () => {
      found.push(old);
      return path;
    });
  }

  next = next.replace(new RegExp(`\\b(${Object.keys(IDENTIFIERS).join('|')})\\b`, 'g'), (old) => {
    found.push(old);
    return IDENTIFIERS[old];
  });

  if (/common\/app-footer['"]/.test(next)) next = next.replace(/\bFooterLinkProps\b/g, 'FooterLink');

  for (const [pattern, replacement] of CALLS) {
    const before = next;
    next = next.replace(pattern, replacement);
    if (next !== before) found.push(replacement.split(/[(\s]/, 4).join(' '));
  }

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
