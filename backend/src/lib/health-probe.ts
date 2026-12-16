// review:unreviewed

import { appConfig } from 'shared';
import { isRecord } from 'shared/utils/as-record';
import type { ProbeResult } from '#/lib/health-grades';
import { TTLCache } from '#/lib/ttl-cache';

/** Bounds a stall: a probe goes over the sibling's real network path. */
const probeTimeoutMs = 2_000;

/** One entry per probed service URL. */
const probeCache = new TTLCache<ProbeResult>({ maxEntries: 3, defaultTtlMs: 10_000 });

/** Probes a sibling service's `/health?depth=full`, cached per URL for 10 s; concurrent callers share one probe. */
export const probeService = (baseUrl: string): Promise<ProbeResult> => probeCache.load(baseUrl, () => runProbe(baseUrl));

async function runProbe(baseUrl: string): Promise<ProbeResult> {
  const startedAt = Date.now();
  try {
    // WebSocket services advertise ws(s):// URLs, but /health speaks plain HTTP and fetch() rejects the ws scheme
    const httpBase = baseUrl.replace(/^ws(s?):/, 'http$1:');
    const res = await fetch(`${httpBase}/health?depth=full`, {
      signal: AbortSignal.timeout(probeTimeoutMs),
      headers: { accept: 'application/json' },
    });
    const latencyMs = Date.now() - startedAt;
    if (!res.ok) return { ok: false, latencyMs, reason: `http_${res.status}` };
    const body: unknown = await res.json();
    return { ok: true, latencyMs, body: isRecord(body) ? body : {} };
  } catch (err) {
    const reason = err instanceof Error && err.name === 'TimeoutError' ? 'timeout' : 'unreachable';
    return { ok: false, latencyMs: Date.now() - startedAt, reason };
  }
}

/** Reduces the OAuth service's answer to the status of each of its checks. */
function extractOauthDetails(body: Record<string, unknown>): Record<string, unknown> {
  const components = isRecord(body.components) ? body.components : {};
  return Object.fromEntries(Object.entries(components).map(([name, component]) => [name, isRecord(component) ? (component.status ?? null) : null]));
}

/** Sibling services the api process probes, in the health response's order; yjs and mcp give no details. */
export const probedServices = [
  { name: 'yjs', url: appConfig.yjsUrl, details: () => ({}) },
  { name: 'mcp', url: appConfig.mcpUrl, details: () => ({}) },
  { name: 'oauth', url: appConfig.oauthUrl, details: extractOauthDetails },
] as const;
