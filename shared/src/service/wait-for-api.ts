// review:reviewed by:flipvanhaaren (2026-12-12, 26583c6d)

import { context } from '@opentelemetry/api';
import { suppressTracing } from '@opentelemetry/core';
import { appConfig } from '../config-builder/app-config.ts';
import { sleep } from '../utils/sleep.ts';

const probeIntervalMs = 100;

/** Probing this long without a response throws. */
const waitTimeoutMs = 60_000;

/** Waits for the API health endpoint to respond (locally on its own port). */
export async function waitForApi(): Promise<void> {
  const healthUrl = appConfig.isLocal ? `http://localhost:${appConfig.services.backend.port}/health` : `${appConfig.apiUrl}/health`;
  const start = Date.now();

  while (Date.now() - start < waitTimeoutMs) {
    try {
      // No span: connection errors are expected while the API boots.
      const res = await context.with(suppressTracing(context.active()), () =>
        fetch(healthUrl, { method: 'HEAD', signal: AbortSignal.timeout(2000) }),
      );
      if (res.ok) return;
    } catch {}
    await sleep(probeIntervalMs);
  }

  throw new Error(`Backend not ready after ${waitTimeoutMs}ms`);
}
