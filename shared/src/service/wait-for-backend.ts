import { context } from '@opentelemetry/api';
import { suppressTracing } from '@opentelemetry/core';
import { appConfig } from '../config-builder/app-config.ts';
import { sleep } from '../utils/sleep.ts';

interface WaitForBackendOptions {
  /** Milliseconds between two probes. */
  interval?: number;
  /** Milliseconds of probing before it throws. */
  timeout?: number;
}

/** Waits for the backend to answer, locally on its own port: `backendUrl` may point at a dev server not yet up. */
export async function waitForBackend({ interval = 2000, timeout = 60_000 }: WaitForBackendOptions = {}): Promise<void> {
  const healthUrl = appConfig.isLocal ? `http://localhost:${appConfig.services.backend.port}/health` : `${appConfig.backendUrl}/health`;
  const start = Date.now();

  while (Date.now() - start < timeout) {
    try {
      // No span: a refused connection is the expected wait, and its exception would reach the monitor as an error.
      const res = await context.with(suppressTracing(context.active()), () =>
        fetch(healthUrl, { method: 'HEAD', signal: AbortSignal.timeout(2000) }),
      );
      if (res.ok) return;
    } catch {}
    await sleep(interval);
  }

  throw new Error(`Backend not ready after ${timeout}ms`);
}
