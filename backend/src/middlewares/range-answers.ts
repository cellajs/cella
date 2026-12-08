import type { Context } from 'hono';
import type { ProductEntityType } from 'shared';
import { backgroundTierMs } from 'shared/sync/sync-pace';
import type { Env } from '#/core/context';
import { xMiddleware } from '#/core/x-middleware';
import { tenantWriteCount } from '#/db/tenant-context';
import { TTLCache } from '#/lib/ttl-cache';
import { accessFrom } from '#/permissions/access';
import { readClassOf } from '#/permissions/read-class';

/**
 * How long a range answer is kept: the readers of one change frame fetch within it, wherever they are. Open race: a
 * background reader waits as long as the answer lives, and timer drift decides whether it takes it or reads again.
 */
const rangeAnswerLifetimeMs = backgroundTierMs.min;

/** The longest answer kept, in characters: a longer one costs its memory for a burst that is rare. */
const maxRangeAnswerLength = 256 * 1024;

/** How many requests one kept answer serves; the next one runs the route and its limiter, and keeps a new answer. */
const maxServesPerAnswer = 100;

interface KeptAnswer {
  body: string;
  /** `tenantWriteCount` when the read began: a later count means a write the answer may not hold. */
  writes: number;
  servesLeft: number;
}

const keptAnswers = new TTLCache<KeptAnswer>({ maxSize: 5000, defaultTtl: rangeAnswerLifetimeMs });

/** A read of an answer that is being made, with `tenantWriteCount` from when it began. */
interface RunningRead {
  body: Promise<string | undefined>;
  writes: number;
}

/** The read of each answer that is being made, for the requests that arrive meanwhile. */
const readsInFlight = new Map<string, RunningRead>();

/** How many reads a request waits for in a row when a write crossed each, before it runs the route itself. */
const maxWaits = 3;

/** Forgets every kept answer, for a test that starts clean. */
export function clearRangeAnswers(): void {
  keptAnswers.clear();
}

const kept = (ctx: Context<Env>, body: string) => ctx.body(body, 200, { 'Content-Type': 'application/json', 'X-Range-Answer': 'kept' });

/** The body of the response the route just gave, when it is a 200 short enough to keep. */
async function shareableBody(ctx: Context<Env>): Promise<string | undefined> {
  if (ctx.error || ctx.res.status !== 200) return undefined;
  const body = await ctx.res.clone().text();
  return body.length <= maxRangeAnswerLength ? body : undefined;
}

/**
 * Lets the readers of one change frame share the answer to its range fetch. A product list route declares it in
 * `xCache`, which runs after its guards and ahead of its limiter, when a range read's answer depends on the reader's
 * read class and the URL alone.
 *
 * A request with a range (`afterSeq`, `untilSeq`) takes the answer kept for its tenant, organization, read class and
 * URL. Without one it runs the route, and its answer is kept for `rangeAnswerLifetimeMs`. Requests that arrive while
 * that read runs wait for it. An answer is never served across a write the tenant committed in this process since its
 * read began: the writer's next read returns its own write, and the requests that waited share the next read.
 */
export const sharedRangeAnswers = (entityType: ProductEntityType) =>
  xMiddleware(
    {
      functionName: 'sharedRangeAnswers',
      type: 'x-cache',
      requires: ['tenant', 'organization'],
      name: 'Shared range answers',
      description: `Readers who passed the guards with the same read grants, roles and access scopes share the answer to one range fetch (\`afterSeq\`, \`untilSeq\`) for ${rangeAnswerLifetimeMs / 1000} seconds. A request that takes it spends no read budget.`,
    },
    async (ctx, next) => {
      const { afterSeq, untilSeq } = ctx.req.query();
      const tenantId = ctx.var.tenantId;
      const organizationId = ctx.var.organization.id;
      if (!afterSeq || !untilSeq) return next();
      const readClass = readClassOf(accessFrom(ctx), entityType, organizationId);
      if (readClass === null) return next();

      const answerKey = `${tenantId}|${organizationId}|${entityType}|${readClass}|${ctx.req.path}${new URL(ctx.req.url).search}`;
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
        // A write that committed since the read began may be the requester's own, which that read missed.
        if (tenantWriteCount(tenantId) === running.writes) return kept(ctx, body);
      }

      const writes = tenantWriteCount(tenantId);
      const read = next().then(
        () => shareableBody(ctx),
        () => undefined,
      );
      readsInFlight.set(answerKey, { body: read, writes });
      const body = await read.finally(() => readsInFlight.delete(answerKey));
      if (body !== undefined && tenantWriteCount(tenantId) === writes) {
        keptAnswers.set(answerKey, { body, writes, servesLeft: maxServesPerAnswer });
      }
    },
  );
