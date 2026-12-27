// review:unreviewed

import { describe, expect, it } from 'vitest';
import { serviceBundleExternals } from './bundle-externals.ts';

describe('serviceBundleExternals', () => {
  it('keeps shared and listed packages external, subpaths included', () => {
    const { external } = serviceBundleExternals(['pg-logical-replication'], {});
    const isExternal = (name: string) => external.some((pattern) => pattern.test(name));

    for (const name of ['pg', 'pg/lib/client', '@opentelemetry/api', 'pino-pretty', 'thread-stream', 'pg-logical-replication']) {
      expect(isExternal(name), name).toBe(true);
    }
    for (const name of ['pg-boss', 'hono', 'jsdom', 'thread-stream-extra']) expect(isExternal(name), name).toBe(false);
  });

  it('accepts dependencies the bundle loads from disk', () => {
    expect(() => serviceBundleExternals(['@napi-rs/canvas'], { pg: '^8', 'pino-pretty': '^13', '@napi-rs/canvas': '^0.1' })).not.toThrow();
  });

  it('rejects a dependency the bundle inlines, since the --prod image install would carry it unused', () => {
    expect(() => serviceBundleExternals([], { pg: '^8', jose: '^6', 'web-push': '^3' })).toThrow(/devDependencies.*jose, web-push/);
  });
});
