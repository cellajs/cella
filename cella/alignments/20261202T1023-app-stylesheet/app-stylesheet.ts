/**
 * Codemod: the app's stylesheets merge into `tailwind.app.css`, the entry that imports the template's `tailwind.css`.
 *
 * `rewrite` does five things. It writes `frontend/src/styling/tailwind.app.css` from the app's `app.css` and
 * `app-utilities.css` and deletes the two. It drops their `ignored` entries from `cella/cella.config.ts`. It re-points
 * a script's import of `styling/tailwind.css` to the new entry. It adds the `plus-grain.css` import to a script that
 * paints `plus-grain`. And it appends `resting-text`, which left the template, to the app stylesheet when a script
 * still uses it. `inventory` lists all five without writing.
 *
 * Usage (from the repo root):
 *   pnpm exec tsx cella/alignments/<id>/app-stylesheet.ts inventory frontend
 *   pnpm exec tsx cella/alignments/<id>/app-stylesheet.ts rewrite   frontend
 */

import { existsSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { extname, join } from 'node:path';

const STYLING = 'frontend/src/styling';
const ENTRY = `${STYLING}/tailwind.app.css`;
/** In the order `tailwind.css` imported them, which the merged file keeps. */
const OLD_FILES = [`${STYLING}/app.css`, `${STYLING}/app-utilities.css`];
const GRADIENTS = `${STYLING}/gradients.app.css`;
const GRAIN = `${STYLING}/plus-grain.css`;
const CONFIG = 'cella/cella.config.ts';
const SKIP_DIRS = new Set(['node_modules', 'dist', 'build', 'coverage', '.git', '.turbo', 'gen', 'public']);
const SCRIPTS = new Set(['.ts', '.tsx', '.mts']);

/** The file as the template ships it, for an app it did not reach. */
const STUB = `/* The app's own stylesheet, and the one main.tsx loads. It imports the template's first, which puts everything below
   after it: a \`@theme\` key replaces the template's, an \`@utility\` or \`@custom-variant\` joins Tailwind's own, and a plain
   rule, in no layer, outranks every layered rule and utility. The template ships it with these imports alone. */
@import "./tailwind.css";
@import "./gradients.app.css" layer(base); /* The backdrop of the auth, marketing and thumbnail pages */
`;

/** `resting-text` and its token as the template held them. */
const RESTING_TEXT = `/* A card in a long list, such as a board, rests one step below full strength: a title still leads the card. It comes up
   to full under the pointer or with focus inside. Set it only while the card is idle (not current). In dark it stays at
   the reading step: lower, a phone board read grey, where no hover lifts a card. */
:root {
  --foreground-rest: oklch(0.37 0.013 285.8);
}

.dark {
  --foreground-rest: oklch(0.871 0.006 286.3);
}

:root,
.dark {
  @variant more-contrast {
    --foreground-rest: var(--foreground);
  }
}

/* The \`:root &\` bump outranks Card's \`text-card-foreground\`; the transition stays with the card, which may have its own. */
@utility resting-text {
  :root & {
    color: var(--foreground-rest);
  }
  @media (hover: hover) {
    :root &:hover {
      color: var(--foreground);
    }
  }
  /* On a touch screen only keyboard focus counts: a tap leaves focus behind, which would hold it up */
  @media (pointer: fine) {
    :root &:focus-within {
      color: var(--foreground);
    }
  }
  :root &:is(:focus-visible, :has(:focus-visible)) {
    color: var(--foreground);
  }
}
`;

/** Recursively collect the files under a root whose extension is in `extensions`, skipping generated and vendored folders. */
function collect(root: string, extensions: Set<string>, out: string[]): void {
  // A default root an app deleted.
  if (!existsSync(root)) return;
  if (!statSync(root).isDirectory()) {
    if (extensions.has(extname(root))) out.push(root);
    return;
  }
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    const full = join(root, entry.name);
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) collect(full, extensions, out);
    } else if (extensions.has(extname(entry.name)) && !/\.(?:d|gen)\.tsx?$/.test(entry.name)) out.push(full);
  }
}

/** An old stylesheet without the header comment that explained the two-file split, as its imports and the rest. */
function parts(source: string): { imports: string[]; rest: string } {
  const body = source.replace(/^\s*\/\*\s*The app's own[\s\S]*?\*\/\s*/, '');
  const imports: string[] = [];
  const rest = body
    .split('\n')
    .filter((line) => {
      if (!/^@import\s/.test(line)) return true;
      imports.push(line);
      return false;
    })
    .join('\n')
    .trim();
  return { imports, rest };
}

/** The app stylesheet: `head` with the old files' imports after its own and their rules below. */
function merged(head: string, old: { imports: string[]; rest: string }[]): string {
  const lines = head.trimEnd().split('\n');
  const lastImport = lines.findLastIndex((line) => /^@import\s/.test(line));
  lines.splice(lastImport + 1, 0, ...old.flatMap(({ imports }) => imports));
  const rules = old.map(({ rest }) => rest).filter(Boolean);
  return `${[lines.join('\n'), ...rules].join('\n\n')}\n`;
}

const [mode = 'inventory', ...roots] = process.argv.slice(2);
if (!['inventory', 'rewrite'].includes(mode) || roots.length === 0) {
  console.error('Usage: app-stylesheet.ts <inventory|rewrite> <roots…>');
  process.exit(2);
}
const writes = mode === 'rewrite';

// 1. The two old stylesheets become the entry.
const oldFiles = OLD_FILES.filter((file) => existsSync(file));
const onDisk = existsSync(ENTRY) ? readFileSync(ENTRY, 'utf8') : null;
let entry = onDisk ?? STUB;
if (onDisk === null && oldFiles.length === 0) console.log(`${writes ? 'wrote' : 'write'}  ${ENTRY}: the template's stub`);
// An app without the backdrop deleted its gradients file: its entry imports none.
const gradientsImport = /^@import\s+["']\.\/gradients\.app\.css["'].*\n/m;
if (!existsSync(GRADIENTS) && gradientsImport.test(entry)) {
  entry = entry.replace(gradientsImport, '');
  console.log(`${writes ? 'dropped' : 'drop'}  ${ENTRY}: the import of ${GRADIENTS}, a file the app does not have`);
}
if (oldFiles.length > 0) {
  entry = merged(
    entry,
    oldFiles.map((file) => parts(readFileSync(file, 'utf8'))),
  );
  console.log(`${writes ? 'wrote' : 'write'}  ${ENTRY} from ${oldFiles.join(' and ')}`);
}

// 2. Their entries in the CLI config.
let dropped = 0;
if (existsSync(CONFIG)) {
  const kept = readFileSync(CONFIG, 'utf8')
    .split('\n')
    .filter((line) => {
      const path = line.match(/^\s*(['"`])([^'"`]+)\1,?\s*(?:\/\/.*)?$/)?.[2];
      if (!path || !OLD_FILES.includes(path)) return true;
      dropped++;
      console.log(`${writes ? 'dropped' : 'drop'}  ${CONFIG}: ${path}`);
      return false;
    });
  if (writes && dropped > 0) writeFileSync(CONFIG, kept.join('\n'));
}

// 3 to 5 read the scripts under the roots.
const scripts: string[] = [];
for (const root of roots) collect(root, SCRIPTS, scripts);
let repointed = 0;
let grainImports = 0;
let usesRestingText = false;
for (const file of scripts) {
  const source = readFileSync(file, 'utf8');
  let next = source.replace(/(\bfrom\s*|\bimport\s*\(?\s*)(['"])([^'"\n]*styling\/tailwind)\.css\2/g, (_match, before: string, quote: string, path: string) => {
    repointed++;
    console.log(`${writes ? 'rewrote' : 'rewrite'}  ${file}: ${path}.css -> ${path}.app.css`);
    return `${before}${quote}${path}.app.css${quote}`;
  });
  if (/(?<![\w-])plus-grain(?![\w.-])/.test(source) && !/styling\/plus-grain\.css/.test(source)) {
    if (!existsSync(GRAIN) || !file.startsWith('frontend/src/')) console.log(`by hand  ${file}: paints plus-grain, and ${GRAIN} is not imported`);
    else {
      grainImports++;
      console.log(`${writes ? 'added' : 'add'}  ${file}: import '~/styling/plus-grain.css'`);
      next = `import '~/styling/plus-grain.css';\n${next}`;
    }
  }
  if (/(?<![\w-])resting-text(?![\w-])/.test(source)) usesRestingText = true;
  if (writes && next !== source) writeFileSync(file, next);
}

// 5. A utility the app still uses and no stylesheet of its own defines.
const stylesheets: string[] = [];
collect('frontend/src', new Set(['.css']), stylesheets);
const definesRestingText = [entry, ...stylesheets.map((file) => readFileSync(file, 'utf8'))].some((css) => /@utility\s+resting-text\b/.test(css));
const appendsRestingText = usesRestingText && !definesRestingText;
if (appendsRestingText) {
  entry = `${entry.trimEnd()}\n\n${RESTING_TEXT}`;
  console.log(`${writes ? 'appended' : 'append'}  ${ENTRY}: resting-text and --foreground-rest`);
}

if (writes) {
  if (entry !== onDisk) writeFileSync(ENTRY, entry);
  for (const file of oldFiles) rmSync(file);
}

const done = writes ? ['merged', 'dropped', 're-pointed', 'added', 'appended'] : ['to merge', 'to drop', 'to re-point', 'to add', 'to append'];
console.log(
  `${oldFiles.length} stylesheets ${done[0]}, ${dropped} config entries ${done[1]}, ${repointed} imports ${done[2]}, ${grainImports} grain imports ${done[3]}, ${appendsRestingText ? 1 : 0} utilities ${done[4]}`,
);
