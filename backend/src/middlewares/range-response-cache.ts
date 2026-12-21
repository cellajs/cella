// review:unreviewed

import type { ProductEntityType } from 'shared';
import { backgroundTierMs } from 'shared/sync/sync-pace';
import type { RequestContext } from '#/core/context';
import { xMiddleware } from '#/core/x-middleware';
import { tenantWriteCount } from '#/db/tenant-transaction';
import { TTLCache } from '#/lib/ttl-cache';
import { accessFrom } from '#/permissions/access';
import { permissionCacheKeyOf } from '#/permissions/permission-cache-key';

/** Readers of one change event fetch within this TTL window. */
const rangeCacheTtlMs = backgroundTierMs.min;

/** Maximum response length in characters eligible for caching. */
const maxCachedRangeLength = 256 * 1024;

/** Maximum hits served from one cached entry before running the route and rate limiter again. */
const maxServesPerEntry = 100;

/** Allowed query parameters for cached range fetches (any extra filter bypasses the cache). */
const rangeFetchParams = new Set(['afterSeq', 'untilSeq', 'maxPageSize']);

interface CachedRangeResponse {
  body: string;
  /** `tenantWriteCount` when the read started; a higher count invalidates this entry. */
  writes: number;
  servesLeft: number;
}

const cachedResponses = new TTLCache<CachedRangeResponse>({ maxEntries: 5000, defaultTtlMs: rangeCacheTtlMs });

interface InFlightRead {
  body: Promise<string | undefined>;
  writes: number;
}

const readsInFlight = new Map<string, InFlightRead>();

/** Maximum consecutive coalesced waits interrupted by tenant writes before running the route directly. */
const maxWaits = 3;

/** Clears all cached range responses (for test isolation). */
export function clearRangeResponseCache(): void {
  cachedResponses.clear();
}

const cachedHit = (ctx: RequestContext, body: string) => ctx.body(body, 200, { 'Content-Type': 'application/json', 'X-Range-Cache': 'hit' });

async function cacheableBody(ctx: RequestContext): Promise<string | undefined> {
  if (ctx.error || ctx.res.status !== 200) return undefined;
  const body = await ctx.res.clone().text();
  return body.length <= maxCachedRangeLength ? body : undefined;
}

/**
 * Caches unfiltered range fetch responses per permission cache key for routes whose output depends only on permissions and URL.
 * Cached responses are never served across a tenant write committed in this process since the read began.
 */
export const rangeResponseCache = (entityType: ProductEntityType) =>
  xMiddleware(
    {
      functionName: 'rangeResponseCache',
      type: 'x-cache',
      requires: ['tenant', 'organization'],
      name: 'Range response cache',
      description: `Readers who passed the guards with the same permission cache key share a cached response for unfiltered range fetches (\`afterSeq\`, \`untilSeq\`, \`maxPageSize\`) for ${rangeCacheTtlMs / 1000} seconds. Cache hits do not count toward the read rate limit.`,
    },
    async (ctx, next) => {
      const query = ctx.req.query();
      const tenantId = ctx.var.tenantId;
      const organizationId = ctx.var.organization.id;
      if (!query.afterSeq || !query.untilSeq) return next();
      if (!Object.keys(query).every((name) => rangeFetchParams.has(name))) return next();
      const permissionKey = permissionCacheKeyOf(accessFrom(ctx), entityType, organizationId);
      if (permissionKey === null) return next();

      const cacheKey = `${tenantId}|${organizationId}|${entityType}|${permissionKey}|${ctx.req.path}${new URL(ctx.req.url).search}`;
      for (let waits = 0; ; waits++) {
        const entry = cachedResponses.get(cacheKey);
        if (entry && entry.writes === tenantWriteCount(tenantId) && entry.servesLeft > 0) {
          entry.servesLeft--;
          return cachedHit(ctx, entry.body);
        }

        const running = readsInFlight.get(cacheKey);
        if (!running) break;
        if (waits === maxWaits) return next();
        const body = await running.body;
        if (body === undefined) return next();
        // A write committed after the read started may belong to this caller and be missing from that read.
        if (tenantWriteCount(tenantId) === running.writes) return cachedHit(ctx, body);
      }

      const writes = tenantWriteCount(tenantId);
      const read = next().then(
        () => cacheableBody(ctx),
        () => undefined,
      );
      readsInFlight.set(cacheKey, { body: read, writes });
      const body = await read.finally(() => readsInFlight.delete(cacheKey));
      if (body !== undefined && tenantWriteCount(tenantId) === writes) {
        cachedResponses.set(cacheKey, { body, writes, servesLeft: maxServesPerEntry });
      }
    },
  );
