// review:unreviewed

import { expect, it } from 'vitest';
import { serviceBundleExternals } from './bundle-externals.ts';

it('keeps the shared patterns and the dependencies external, subpaths included', () => {
  const external = serviceBundleExternals({ 'pg-logical-replication': '^2', '@napi-rs/canvas': '^0.1' });
  const isExternal = (name: string) => external.some((pattern) => pattern.test(name));

  for (const name of ['pg', 'pg/lib/client', '@opentelemetry/api', 'pino-pretty', 'thread-stream', 'pg-logical-replication', '@napi-rs/canvas/x']) {
    expect(isExternal(name), name).toBe(true);
  }
  for (const name of ['pg-boss', 'hono', 'jsdom', 'thread-stream-extra']) expect(isExternal(name), name).toBe(false);
});
