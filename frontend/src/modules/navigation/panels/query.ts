// review:unreviewed

import { queryOptions } from '@tanstack/react-query';
import { appConfig } from 'shared';
import { type HealthResponse, healthResponseSchema } from 'shared/health-status';

const healthUrl = `${appConfig.apiUrl}/health?depth=full`;
const healthPollMs = 30_000;
const healthTimeoutMs = 8000;

/** Reads no query signal: opening the panel unmounts the indicator, and query-core would then abort the fetch. */
async function fetchHealth(): Promise<HealthResponse | null> {
  try {
    const response = await fetch(healthUrl, { cache: 'no-store', signal: AbortSignal.timeout(healthTimeoutMs) });
    // A 503 still carries the diagnostics: it states which component is down.
    if (!response.ok && response.status !== 503) return null;
    // A gateway's 503 carries a body of its own, without the components.
    return healthResponseSchema.safeParse(await response.json()).data ?? null;
  } catch {
    return null;
  }
}

export const healthQueryOptions = () =>
  queryOptions({
    queryKey: ['health'],
    queryFn: fetchHealth,
    refetchInterval: healthPollMs,
    staleTime: healthPollMs,
    // Transient health data: not persisted to IDB.
    meta: { persist: false },
  });
