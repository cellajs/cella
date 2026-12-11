// review status:unreviewed

import { context } from '@opentelemetry/api';
import { suppressTracing } from '@opentelemetry/core';
import { appConfig } from '../config-builder/app-config.ts';
import { sleep } from '../utils/sleep.ts';

const probeIntervalMs = 2000;

/** Probing this long without an answer throws. */
const waitTimeoutMs = 60_000;

/** Waits for the API to answer, locally on its own port: `apiUrl` may point at a dev server not yet up. */
export async function waitForApi(): Promise<void> {
  const healthUrl = appConfig.isLocal ? `http://localhost:${appConfig.services.backend.port}/health` : `${appConfig.apiUrl}/health`;
  const start = Date.now();

  while (Date.now() - start < waitTimeoutMs) {
    try {
      // No span: a refused connection is the expected wait, and its exception would reach the monitor as an error.
      const res = await context.with(suppressTracing(context.active()), () =>
        fetch(healthUrl, { method: 'HEAD', signal: AbortSignal.timeout(2000) }),
      );
      if (res.ok) return;
    } catch {}
    await sleep(probeIntervalMs);
  }

  throw new Error(`Backend not ready after ${waitTimeoutMs}ms`);
}
