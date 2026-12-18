// review:unreviewed

import { appConfig } from 'shared';
import { type HealthComponent, healthResponseSchema } from 'shared/health-status';
import { parseJson } from 'shared/utils/parse-json';
import { TTLCache } from '#/lib/ttl-cache';

/** Bounds a stall: a probe goes over the sibling's real network path. */
const probeTimeoutMs = 2_000;

/** One entry per probed service URL. */
const probeCache = new TTLCache<HealthComponent>({ maxEntries: 3, defaultTtlMs: 10_000 });

/** Grades a sibling service by its `/health?depth=full`, cached per URL for 10 s; concurrent callers share one probe. */
export const probeService = (baseUrl: string): Promise<HealthComponent> => probeCache.load(baseUrl, () => runProbe(baseUrl));

/** The sibling's own status, with the reasons of its components; an unreachable service is unhealthy here. */
async function runProbe(baseUrl: string): Promise<HealthComponent> {
  try {
    // WebSocket services advertise ws(s):// URLs, but /health speaks plain HTTP and fetch() rejects the ws scheme
    const httpBase = baseUrl.replace(/^ws(s?):/, 'http$1:');
    const res = await fetch(`${httpBase}/health?depth=full`, {
      signal: AbortSignal.timeout(probeTimeoutMs),
      headers: { accept: 'application/json' },
    });
    if (!res.ok && res.status !== 503) return { status: 'unhealthy', reason: `http_${res.status}` };
    const health = healthResponseSchema.safeParse(parseJson(await res.text())).data;
    // A service of another release can answer a shape this one cannot read during a deploy: slow, not down.
    if (!health) return { status: 'degraded', reason: 'health_unreadable' };
    const reasons = Object.values(health.components).flatMap(({ reason }) => (reason ? [reason] : []));
    return { status: health.status, reason: reasons.length ? reasons.join(',') : undefined };
  } catch (err) {
    const reason = err instanceof Error && err.name === 'TimeoutError' ? 'timeout' : 'unreachable';
    return { status: 'unhealthy', reason };
  }
}

/** Sibling services the api process probes, in the health response's order. */
export const probedServices = [
  { name: 'yjs', url: appConfig.yjsUrl },
  { name: 'mcp', url: appConfig.mcpUrl },
  { name: 'oauth', url: appConfig.oauthUrl },
] as const;
