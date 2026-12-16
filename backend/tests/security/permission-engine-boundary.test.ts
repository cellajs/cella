// review:unreviewed

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

// The one file allowed to call the engine directly: the wrapper itself.
const engineWrapperPath = path.join(repoRoot, 'shared/src/permissions/check-access.ts');

const sourceRoots = ['shared/src', 'backend/src', 'frontend/src', 'yjs/src', 'cdc/src', 'mcp/src'];

/** Matches an import of `getDecision` or `getDecisionsPerRow`, not a mention in a doc comment. */
const engineImportPattern = /import\s*(?:type\s*)?\{[^}]*\bgetDecision(?:sPerRow)?\b[^}]*\}\s*from\s*['"][^'"]+['"]/s;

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

// Production code reaches the raw permission engine only through the wrappers in `check-access.ts`.
describe('permission engine boundary', () => {
  it('only check-access.ts imports getDecision or getDecisionsPerRow directly', () => {
    const offenders = sourceRoots
      .flatMap((root) => walk(path.join(repoRoot, root)))
      .filter((file) => file !== engineWrapperPath)
      .filter((file) => engineImportPattern.test(readFileSync(file, 'utf8')))
      .map((file) => path.relative(repoRoot, file));

    expect(
      offenders,
      `getDecision and getDecisionsPerRow must be reached only via checkAccess (the actor-guarded wrapper). Offending files:\n  ${offenders.join('\n  ')}`,
    ).toEqual([]);
  });
});
