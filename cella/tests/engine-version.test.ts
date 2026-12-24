// review:unreviewed

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { pinnedNodeVersion } from '@cellajs/cli/infra/contract';
import { describe, expect, it } from 'vitest';

const repoRoot = path.resolve(import.meta.dirname, '../..');

const readManifest = (manifest: string) =>
  JSON.parse(readFileSync(path.join(repoRoot, manifest), 'utf8')) as {
    engines?: { node?: string };
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
  };

const cliRange = (manifest: string): string | undefined => {
  const pkg = readManifest(manifest);
  return pkg.dependencies?.['@cellajs/cli'] ?? pkg.devDependencies?.['@cellajs/cli'];
};

describe('the engine version', () => {
  // The menu and CI run the root's copy; the engine image and the Pulumi program run the cella package's.
  it('is one range in the root and in the cella package', () => {
    expect(cliRange('package.json')).toBeTypeOf('string');
    expect(cliRange('cella/package.json')).toBe(cliRange('package.json'));
  });
});

describe('the Node the engine deploys', () => {
  // The deploy takes the newest Node the installed CLI pins within the root range: a floor above every pin fails it.
  it('is one the installed CLI pins within the root engines.node', () => {
    const enginesNode = readManifest('package.json').engines?.node;
    if (!enginesNode) throw new Error('the root package.json has no engines.node');
    expect(() => pinnedNodeVersion(enginesNode)).not.toThrow();
  });
});
