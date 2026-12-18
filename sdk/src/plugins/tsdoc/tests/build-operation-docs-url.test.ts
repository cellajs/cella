// review:reviewed by:flipvanhaaren (2026-12-18, fb4bd393)

import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { config } from 'shared/config/config.default';
import { servicePaths } from 'shared/config-builder/service-paths';
import { describe, expect, it } from 'vitest';
import { buildOperationDocsUrl } from '../plugin';

// The URL must match what the frontend operations route reads: `operationTag` and a `generateOperationHash` anchor.
describe('buildOperationDocsUrl', () => {
  it('builds a frontend docs link with the operationTag param and hash anchor', () => {
    const url = buildOperationDocsUrl('post', '/auth/check-email', 'auth');
    expect(url).toBe(`${config.origin}/docs/operations?operationTag=auth#tag/auth/POST/auth/check-email`);
  });
});

// The generated SDK is committed and present on a clean checkout.
const generatedSdk = resolve(__dirname, '../../../../gen/sdk.gen.ts');

describe('generated sdk.gen.ts docs links', () => {
  it('contains no legacy api.cellajs.com/docs# links', () => {
    if (!existsSync(generatedSdk)) return;
    const source = readFileSync(generatedSdk, 'utf-8');
    expect(source).not.toMatch(/\/docs#tag\//);
    expect(source).not.toContain(`${config.origin}${servicePaths.backend}/docs`);
  });

  it('emits docs links in the expected frontend format', () => {
    if (!existsSync(generatedSdk)) return;
    const source = readFileSync(generatedSdk, 'utf-8');
    const links = source.match(/https?:\/\/[^)\s]*\/docs\/operations\?operationTag=[^)\s]+/g) ?? [];
    expect(links.length).toBeGreaterThan(0);
    for (const link of links) {
      expect(link).toMatch(new RegExp(`^${escapeRegExp(config.origin)}/docs/operations\\?operationTag=[^#]+#tag/[^/]+/[A-Z]+/`));
    }
  });
});

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
