// review:reviewed by:flipvanhaaren (2026-12-16, 277cb9f8)

/**
 * Codemod: a class or custom property that left tailwind.css takes the name that replaces it.
 *
 * `rewrite` replaces, in every .ts, .tsx, .css and .mdx file under the roots, a color that went (`COLORS`) after a
 * color utility's prefix, a whole class (`CLASSES`), a class that becomes several where no variant precedes it
 * (`EXPANSIONS`), the `text-editing:` variant and a `var()` of a property that went (`PROPERTIES`). `inventory` lists
 * the same without writing. Both list what needs a hand (`MANUAL`): the README's manual steps say what each becomes.
 * A second run changes nothing.
 *
 * Usage (from the repo root):
 *   pnpm exec tsx cella/alignments/<id>/tailwind-consolidation.ts inventory frontend/src
 *   pnpm exec tsx cella/alignments/<id>/tailwind-consolidation.ts rewrite   frontend/src
 */

import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import { parseArgs } from 'node:util';

const SKIP_DIRS = new Set(['node_modules', 'dist', 'build', 'coverage', 'gen', 'public', 'alignments', '.git', '.claude', '.scratch', '.todos']);
const SCANNED = new Set(['.ts', '.tsx', '.css', '.mdx']);

/** A color name after a color utility's prefix (`bg-`, `text-`, `border-`), longest name first. */
const COLORS: Record<string, string> = {
  'faint-foreground': 'muted-foreground',
  'sidebar-accent-foreground': 'foreground',
  'sidebar-foreground': 'foreground',
  'sidebar-accent': 'background/35',
  'sidebar-border': 'border',
  'sidebar-ring': 'ring',
  sidebar: 'muted',
  indicator: 'primary',
  'panel-edge': 'border',
  'destructive-foreground': 'intent-foreground',
  'success-foreground': 'intent-foreground',
  'warning-foreground': 'intent-foreground',
  'info-foreground': 'intent-foreground',
  'background-hover': 'hover',
  'muted-hover': 'muted/80',
  'glass-edge-hover': 'foreground/30',
  'edge-overlay': 'foreground/10',
};

/** A whole class, under any variant. */
const CLASSES: Record<string, string> = {
  'text-2xs': 'text-xs',
  'link-decoration-strong': 'decoration-current',
  'animate-skeleton': 'animate-pulse',
  'soft-bg-strong': 'bg-(--intent-color)/18',
  'soft-bg-stronger': 'bg-(--intent-color)/26',
  'soft-border-medium': 'border-(--intent-color)/40',
  'soft-text-strong': 'soft-text',
  'soft-text-stronger': 'soft-text',
};

/** A class that becomes several, where no variant precedes it. */
const EXPANSIONS: Record<string, string> = {
  'stuck-edge': 'border-b border-transparent transition-colors data-stuck:border-border',
  'page-enter': 'transition-[opacity,translate] duration-200 ease-out starting:opacity-0 motion-safe:starting:translate-y-1',
  'strip-fade': 'opacity-50 transition-opacity group-hover/strip:opacity-100 group-focus-visible/strip:opacity-100',
  edgeless: 'border-transparent more-contrast:border-(--edge-raised)',
};

/** A custom property read through `var()`. */
const PROPERTIES: Record<string, string> = {
  'faint-foreground': 'muted-foreground',
  indicator: 'primary',
  secondary: 'muted',
  accent: 'muted',
  popover: 'background',
  sidebar: 'muted',
  'sidebar-ring': 'ring',
  'sidebar-border': 'border',
  'panel-edge': 'border',
  'card-foreground': 'foreground',
  'popover-foreground': 'foreground',
  'secondary-foreground': 'foreground',
  'accent-foreground': 'foreground',
  'sidebar-foreground': 'foreground',
  'sidebar-accent-foreground': 'foreground',
  'destructive-foreground': 'intent-foreground',
  'success-foreground': 'intent-foreground',
  'warning-foreground': 'intent-foreground',
  'info-foreground': 'intent-foreground',
};

/** What the README's manual steps replace: a class with no single successor, and a property an app sets itself. */
const MANUAL = new RegExp(
  [
    `(?<=:)(?:${Object.keys(EXPANSIONS).join('|')})(?![\\w-])`,
    '(?<![\\w-])(?:resting-avatar|focus-inner|focus-gap|choice-set|soft-gradient)(?![\\w-])',
    '(?<![\\w-])animate-(?:dot-landed|accordion-(?:up|down)|collapsible-(?:up|down))(?![\\w-])',
    '--(?:chart-[1-5]|background-hover|muted-hover|avatar-rest(?:-foreground)?|edge-overlay|glass-edge-hover|link-decoration-strong)(?![\\w-])',
    `(?<=^\\s*)--(?:${Object.keys(PROPERTIES).join('|')}|sidebar-accent)\\s*:`,
    '(?<=-)(?:sidebar-accent|muted-hover|glass-edge-hover|edge-overlay)/\\d',
  ].join('|'),
  'gm',
);

const colorUse = new RegExp(
  `(?<=(?<![\\w-])(?:[^\\s"'\`:]+:)*(?:bg|text|border|ring|ring-offset|inset-ring|outline|fill|stroke|decoration|divide|from|via|to|caret|accent)-)(${Object.keys(COLORS).join('|')})(?![\\w-])`,
  'g',
);
const classUse = new RegExp(`(?<![\\w-])(${Object.keys(CLASSES).join('|')})(?![\\w-])`, 'g');
const expansionUse = new RegExp(`(?<![\\w:-])(${Object.keys(EXPANSIONS).join('|')})(?![\\w-])`, 'g');
const propertyUse = new RegExp(`(?<=var\\(--)(${Object.keys(PROPERTIES).join('|')})(?=\\s*[,)])`, 'g');
const variantUse = /(?<![\w-])text-editing:/g;

/** The text with every rename applied, how often each old name was found, and the names left for a hand. */
function rename(before: string): { text: string; found: Map<string, number>; manual: Set<string> } {
  const found = new Map<string, number>();
  const count = (name: string) => found.set(name, (found.get(name) ?? 0) + 1);
  const swap = (names: Record<string, string>) => (old: string) => {
    count(old);
    return names[old];
  };

  const text = before
    // A replacement that holds an opacity takes no second one: that use is left for a hand.
    .replace(colorUse, (old: string, _name: string, at: number) => (COLORS[old].includes('/') && before[at + old.length] === '/' ? old : swap(COLORS)(old)))
    .replace(classUse, swap(CLASSES))
    .replace(expansionUse, swap(EXPANSIONS))
    .replace(propertyUse, swap(PROPERTIES))
    .replace(variantUse, () => {
      count('text-editing:');
      return 'in-[.text-editing]:';
    });
  return { text, found, manual: new Set(text.match(MANUAL)?.map((name) => name.trim())) };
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
  console.error('Usage: tailwind-consolidation.ts <inventory|rewrite> <roots…>');
  process.exit(1);
}

let changed = 0;
let byHand = 0;
for (const root of roots.filter(existsSync)) {
  for (const file of filesUnder(root)) {
    const before = readFileSync(file, 'utf8');
    const { text, found, manual } = rename(before);
    if (manual.size > 0) {
      byHand++;
      console.info(`${file}: by hand: ${[...manual].join(', ')}`);
    }
    if (text === before) continue;
    changed++;
    console.info(`${file}: ${[...found].map(([name, times]) => `${name} x${times}`).join(', ')}`);
    if (mode === 'rewrite') writeFileSync(file, text);
  }
}
console.info(`${mode === 'rewrite' ? 'Rewrote' : 'Would rewrite'} ${changed} file(s); ${byHand} file(s) need a manual step.`);
