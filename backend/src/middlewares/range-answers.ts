// review:unreviewed

import type { ProductEntityType } from 'shared';
import { backgroundTierMs } from 'shared/sync/sync-pace';
import type { RequestContext } from '#/core/context';
import { xMiddleware } from '#/core/x-middleware';
import { tenantWriteCount } from '#/db/tenant-transaction';
import { TTLCache } from '#/lib/ttl-cache';
import { accessFrom } from '#/permissions/access';
import { readerClassOf } from '#/permissions/reader-class';

/** Readers of one change frame fetch within this lifetime, wherever they are. */
const rangeAnswerLifetimeMs = backgroundTierMs.min;

/** In characters: keeping a longer answer costs memory for a rare burst. */
const maxRangeAnswerLength = 256 * 1024;

/** After this many serves the next request runs the route and its limiter, and keeps a new answer. */
const maxServesPerAnswer = 100;

/** What the client's range fetch names. A route may resolve any other parameter, such as a filter, per reader. */
const rangeFetchParams = new Set(['afterSeq', 'untilSeq', 'maxPageSize']);

interface KeptAnswer {
  body: string;
  /** `tenantWriteCount` when the read began: a later count means a write the answer may not hold. */
  writes: number;
  servesLeft: number;
}

const keptAnswers = new TTLCache<KeptAnswer>({ maxEntries: 5000, defaultTtlMs: rangeAnswerLifetimeMs });

/** A read in progress, with `tenantWriteCount` from when it began. */
interface RunningRead {
  body: Promise<string | undefined>;
  writes: number;
}

const readsInFlight = new Map<string, RunningRead>();

/** Reads a request waits for in a row when a write crossed each, before it runs the route itself. */
const maxWaits = 3;

/** Forgets every kept answer, for a test that starts clean. */
export function clearRangeAnswers(): void {
  keptAnswers.clear();
}

const kept = (ctx: RequestContext, body: string) => ctx.body(body, 200, { 'Content-Type': 'application/json', 'X-Range-Answer': 'kept' });

async function keepableBody(ctx: RequestContext): Promise<string | undefined> {
  if (ctx.error || ctx.res.status !== 200) return undefined;
  const body = await ctx.res.clone().text();
  return body.length <= maxRangeAnswerLength ? body : undefined;
}

/**
 * Keeps a range answer for the readers of one reader class, for a route whose answer depends on the class and URL alone.
 * An answer is never served across a write the tenant committed in this process since its read began.
 */
export const keptRangeAnswers = (entityType: ProductEntityType) =>
  xMiddleware(
    {
      functionName: 'keptRangeAnswers',
      type: 'x-cache',
      requires: ['tenant', 'organization'],
      name: 'Kept range answers',
      description: `Readers who passed the guards with the same read grants, roles and access scopes take one kept answer to a range fetch that names \`afterSeq\`, \`untilSeq\` and \`maxPageSize\` alone, for ${rangeAnswerLifetimeMs / 1000} seconds. A request that takes it does not count toward the read rate limit.`,
    },
    async (ctx, next) => {
      const query = ctx.req.query();
      const tenantId = ctx.var.tenantId;
      const organizationId = ctx.var.organization.id;
      if (!query.afterSeq || !query.untilSeq) return next();
      if (!Object.keys(query).every((name) => rangeFetchParams.has(name))) return next();
      const readerClass = readerClassOf(accessFrom(ctx), entityType, organizationId);
      if (readerClass === null) return next();

      const answerKey = `${tenantId}|${organizationId}|${entityType}|${readerClass}|${ctx.req.path}${new URL(ctx.req.url).search}`;
      for (let waits = 0; ; waits++) {
        const answer = keptAnswers.get(answerKey);
        if (answer && answer.writes === tenantWriteCount(tenantId) && answer.servesLeft > 0) {
          answer.servesLeft--;
          return kept(ctx, answer.body);
        }

        const running = readsInFlight.get(answerKey);
        if (!running) break;
        if (waits === maxWaits) return next();
        const body = await running.body;
        if (body === undefined) return next();
        // A write that committed since the read began may be the caller's own, which that read missed.
        if (tenantWriteCount(tenantId) === running.writes) return kept(ctx, body);
      }

      const writes = tenantWriteCount(tenantId);
      const read = next().then(
        () => keepableBody(ctx),
        () => undefined,
      );
      readsInFlight.set(answerKey, { body: read, writes });
      const body = await read.finally(() => readsInFlight.delete(answerKey));
      if (body !== undefined && tenantWriteCount(tenantId) === writes) {
        keptAnswers.set(answerKey, { body, writes, servesLeft: maxServesPerAnswer });
      }
    },
  );
