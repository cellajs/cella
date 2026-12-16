// review:reviewed by:flipvanhaaren (2026-12-16, 9e846681)

/**
 * Codemod: a promise nobody awaits takes `void`.
 *
 * Runs Biome's `noFloatingPromises` from `biome.types.jsonc` over the roots and puts `void ` before each call it
 * reports. Biome's own fix writes `await`, which changes when the code after the call runs, so it is not used.
 * `inventory` lists the calls without writing. A second run changes nothing.
 *
 * It decides nothing about the callee: read each own function the rewrite touched, and give a call whose promise
 * can reject a `.catch` (README, step 1).
 *
 * Usage (from the repo root):
 *   pnpm exec tsx cella/alignments/<id>/void-bare-promises.ts inventory backend/src frontend/src
 *   pnpm exec tsx cella/alignments/<id>/void-bare-promises.ts rewrite   backend/src frontend/src
 */

import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { relative } from 'node:path';
import { parseArgs } from 'node:util';

const { positionals } = parseArgs({ allowPositionals: true });
const [mode = 'inventory', ...roots] = positionals;
if (mode !== 'inventory' && mode !== 'rewrite') throw new Error(`Unknown mode "${mode}": use inventory or rewrite`);

const report = spawnSync(
  'pnpm',
  ['biome', 'lint', '--config-path=biome.types.jsonc', '--only=nursery/noFloatingPromises', '--reporter=github', ...roots],
  { encoding: 'utf8', maxBuffer: 1 << 26 },
);
if (report.error) throw report.error;

/** The calls Biome reports as errors, by file: a story's are notices, which stay. */
const callsByFile = new Map<string, { line: number; column: number }[]>();
for (const reported of report.stdout.split('\n')) {
  const hit = /^::error title=lint\/nursery\/noFloatingPromises,file=([^,]+),line=(\d+),endLine=\d+,col=(\d+),/.exec(reported);
  if (!hit) continue;
  const file = relative(process.cwd(), hit[1]);
  const calls = callsByFile.get(file) ?? [];
  calls.push({ line: Number(hit[2]), column: Number(hit[3]) });
  callsByFile.set(file, calls);
}

let count = 0;
for (const [file, calls] of callsByFile) {
  const lines = readFileSync(file, 'utf8').split('\n');
  // Last call first: an insert moves every column after it on the same line.
  for (const { line, column } of calls.sort((a, b) => b.line - a.line || b.column - a.column)) {
    const text = lines[line - 1];
    count++;
    console.info(`${file}:${line}  ${text.trim().slice(0, 110)}`);
    lines[line - 1] = `${text.slice(0, column - 1)}void ${text.slice(column - 1)}`;
  }
  if (mode === 'rewrite') writeFileSync(file, lines.join('\n'));
}
console.info(`${mode}: ${count} calls in ${callsByFile.size} files`);
