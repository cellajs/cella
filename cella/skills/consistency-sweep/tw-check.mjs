#!/usr/bin/env node
// review:flipvanhaaren status:reviewed (2026-12-12, 6291bd9b)
// Compiles the project's Tailwind CSS for the given classes and prints the rules in cascade order; NONE marks a class
// that emits nothing. Usage, from the repo root: node tw-check.mjs <class> [<class> ...]. See SKILL.md.

import { readFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { loadTailwindNode, repoFiles } from '@cellajs/cli/style';

const repoRoot = path.join(import.meta.dirname, '../../..');
const candidates = process.argv.slice(2);
if (candidates.length === 0) {
  console.error('usage: node tw-check.mjs <class> [<class> ...]');
  process.exit(2);
}

const entry = repoFiles(repoRoot).find(
  (file) =>
    file.startsWith('frontend/src/') &&
    file.endsWith('.css') &&
    /@import\s+['"]tailwindcss['"]/.test(readFileSync(path.join(repoRoot, file), 'utf8')),
);
if (!entry) throw new Error('no frontend stylesheet imports tailwindcss');
const cssFile = path.join(repoRoot, entry);
const css = readFileSync(cssFile, 'utf8')
  // Source scanning is irrelevant here: candidates are passed explicitly.
  .replace(/@source[^;]*;/g, '');

const { compile } = await loadTailwindNode(repoRoot);
const compiler = await compile(css, { base: path.dirname(cssFile), onDependency: () => {} });
const out = compiler.build(candidates);

// The components layer holds focus-effect; the theme, base and @property output is left out.
const layerBlock = (name) => {
  const start = out.indexOf(`@layer ${name}`);
  if (start < 0) return '';
  let depth = 0;
  for (let i = out.indexOf('{', start); i < out.length; i++) {
    if (out[i] === '{') depth++;
    else if (out[i] === '}' && --depth === 0) return out.slice(start, i + 1);
  }
  return out.slice(start);
};
const body = [layerBlock('components'), layerBlock('utilities')].filter(Boolean).join('\n');

for (const c of candidates) {
  // CSS escapes a leading digit as its hex code point and a space: `2xl:hidden` compiles to `.\32 xl\:hidden`.
  const escaped = `.${c.replace(/[^a-zA-Z0-9-]/g, (ch) => `\\${ch}`).replace(/^[0-9]/, (d) => `\\${d.charCodeAt(0).toString(16)} `)}`;
  console.log(`${body.includes(escaped) ? 'ok  ' : 'NONE'} ${c}`);
}
console.log('\n--- compiled CSS (cascade order) ---\n');
console.log(body);
