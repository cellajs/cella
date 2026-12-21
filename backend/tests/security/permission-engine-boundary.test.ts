// review:unreviewed

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

// The one file outside the engine's own folder allowed to call it: the wrapper, which passes the app's rules.
const engineWrapperPath = path.join(repoRoot, 'shared/src/permissions/check-access.ts');
const enginePath = path.join(repoRoot, 'shared/src/permissions/engine') + path.sep;

const sourceRoots = ['shared/src', 'backend/src', 'frontend/src', 'yjs/src', 'cdc/src', 'mcp/src'];

/** Matches an import of a check that takes its rules as a value, not a mention in a doc comment. */
const engineImportPattern =
  /import\s*(?:type\s*)?\{[^}]*\b(?:getDecision|getDecisionsPerRow|getDecisionsForAccesses|readGrantsOf|channelReadGrantsOf|mayAssignRole)\b[^}]*\}\s*from\s*['"][^'"]+['"]/s;

const walk = (dir: string): string[] => {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      // Test support in `testing` folders drives the engine by design.
      if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === 'testing') continue;
      out.push(...walk(full));
    } else if (/\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
};

// Production code reaches the permission engine only through the wrappers in `check-access.ts`: no other file decides on rules of its own.
describe('permission engine boundary', () => {
  it('only check-access.ts imports a check of the engine', () => {
    const offenders = sourceRoots
      .flatMap((root) => walk(path.join(repoRoot, root)))
      .filter((file) => file !== engineWrapperPath && !file.startsWith(enginePath))
      .filter((file) => engineImportPattern.test(readFileSync(file, 'utf8')))
      .map((file) => path.relative(repoRoot, file));

    expect(
      offenders,
      `The engine's checks are reached only through check-access.ts, which passes the app's rules. Offending files:\n  ${offenders.join('\n  ')}`,
    ).toEqual([]);
  });
});
