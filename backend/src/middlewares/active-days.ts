import { sql } from 'drizzle-orm';
import { appConfig } from 'shared';
import type { DbContext } from '#/core/context';
import { baseDb } from '#/db/db';
import { TTLCache } from '#/lib/ttl-cache';
import type { ProofType } from '#/modules/activities/activities-db';
import { activeDaysTable } from '#/modules/actors/active-days-db';
import { actorsTable } from '#/modules/actors/actors-db';
import type { TenantModel } from '#/modules/tenants/tenants-db';
import { log } from '#/utils/logger';
import { withinTimeout } from '#/utils/within-timeout';

const dayMs = 24 * 60 * 60 * 1000;
const retryMs = 60 * 1000;

/** A user's last active day and the active day before it, each `YYYY-MM-DD`. */
export interface ActiveDays {
  last: string;
  /** Null until a second active day. */
  previous: string | null;
}

/** The day before of a user who has no active day before this one. */
export const noDayBefore = 'none';

/**
 * The user's active day before a request's day in its organization (`previousDay`) and in any organization
 * (`previousProjectDay`): each a `YYYY-MM-DD`, `noDayBefore`, or absent when unknown.
 */
interface DaysBefore {
  previousDay?: string;
  previousProjectDay?: string;
}

/**
 * The days a request counts on: its calendar day in the organization, `YYYY-MM-DD`, and each day before it that the app
 * knows. A day before is unknown when its pair's last day lies after `day`. Both are absent without a person's proof,
 * in a tenant kind not counted, for a request answered 400 or above, and after a failed or late stamp.
 */
export interface UsageDays extends DaysBefore {
  day: string;
}

/** The proofs a person acts with: an API key acts for a service account. */
const personProofs = new Set<ProofType>(['session', 'access_token']);

/**
 * The rule of the two days, for a request on `day` and the pair stored before it. A later day moves the pair on, and
 * the last day leaves it. An earlier day (a changed zone, a clock set back) leaves it, and the day before is unknown.
 * The pair a write leaves answers `day` as the pair before it does: a stamp answers from the row it leaves.
 * @returns The day before `day`: a day, `noDayBefore`, or absent when unknown. The pair to store, absent when it stays.
 */
export const nextActiveDays = (stored: ActiveDays | undefined, day: string): { previousDay?: string; write?: ActiveDays } => {
  if (!stored) return { previousDay: noDayBefore, write: { last: day, previous: null } };
  if (stored.last < day) return { previousDay: stored.last, write: { last: day, previous: stored.last } };
  if (stored.last === day) return { previousDay: stored.previous ?? noDayBefore };
  return {};
};

/** One formatter per zone: building one costs far more than formatting with it. */
const dayFormats = new Map<string, Intl.DateTimeFormat>();

const dayFormat = (timeZone: string): Intl.DateTimeFormat => {
  let format = dayFormats.get(timeZone);
  if (!format) {
    try {
      format = new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' });
    } catch {
      format = dayFormat('UTC');
    }
    dayFormats.set(timeZone, format);
  }
  return format;
};

/** The calendar day `at` falls on in `timeZone`, `YYYY-MM-DD`; in UTC for a zone that is missing or unknown to the runtime. */
export const calendarDay = (at: Date, timeZone?: string | null): string => {
  const parts = Object.fromEntries(
    dayFormat(timeZone || 'UTC')
      .formatToParts(at)
      .map(({ type, value }) => [type, value]),
  );
  return `${parts.year}-${parts.month}-${parts.day}`;
};

interface StampOpts {
  userId: string;
  organizationId: string;
  /** The request's calendar day in the organization, `YYYY-MM-DD`. */
  day: string;
}

/**
 * Stamps `day` on the user's pair in the organization and on the user's pair over all organizations, in one statement,
 * and answers the days before it. Each write applies `nextActiveDays` to the latest row under its lock and returns the
 * row it leaves; a write that moves nothing leaves the row as it was. The answer comes from those rows: a concurrent
 * stamp, of the same day or another, has either moved the row before this one locks it or waits for this one.
 * @returns The days before `day`, each absent when unknown.
 */
export const stampActiveDays = async (ctx: DbContext, { userId, organizationId, day }: StampOpts): Promise<DaysBefore> => {
  const { rows } = await ctx.var.db.execute<{
    last: string;
    previous: string | null;
    userLast: string;
    userPrevious: string | null;
  }>(sql`
    WITH stamp AS (
      INSERT INTO ${activeDaysTable} (user_id, organization_id, last_day) VALUES (${userId}, ${organizationId}, ${day}::date)
      ON CONFLICT (user_id, organization_id) DO UPDATE SET
        previous_day = CASE WHEN active_days.last_day < excluded.last_day THEN active_days.last_day ELSE active_days.previous_day END,
        last_day = greatest(active_days.last_day, excluded.last_day)
      RETURNING last_day, previous_day
    ), stamp_user AS (
      UPDATE ${actorsTable} SET
        previous_active_day = CASE WHEN last_active_day < ${day}::date THEN last_active_day ELSE previous_active_day END,
        last_active_day = greatest(last_active_day, ${day}::date)
      WHERE id = ${userId}
      RETURNING last_active_day, previous_active_day
    )
    SELECT to_char(stamp.last_day, 'YYYY-MM-DD') AS last, to_char(stamp.previous_day, 'YYYY-MM-DD') AS previous,
      to_char(stamp_user.last_active_day, 'YYYY-MM-DD') AS "userLast",
      to_char(stamp_user.previous_active_day, 'YYYY-MM-DD') AS "userPrevious"
    FROM stamp, stamp_user`);
  const [left] = rows;
  if (!left) return {};
  return {
    previousDay: nextActiveDays({ last: left.last, previous: left.previous }, day).previousDay,
    previousProjectDay: nextActiveDays({ last: left.userLast, previous: left.userPrevious }, day).previousDay,
  };
};

/**
 * What this process answered per user, organization and day: a day costs one statement per process. A failed stamp
 * answers null for a minute, and a database fault then adds no statement per request.
 */
const answered = new TTLCache<DaysBefore | null>({ maxSize: 50_000, defaultTtl: dayMs });

/**
 * How long a request waits for its stamp, far above the statement's own time. A row lock that a membership write holds
 * then delays the first response of a day by this much at most, and the stamp finishes behind it.
 */
const stampWaitMs = 250;

interface UsageScope {
  tenant: Pick<TenantModel, 'kind'>;
  organization: { id: string; timeZone: string | null };
  user?: { id: string };
  proof?: { type: ProofType };
  /** The HTTP status of the response the client gets. */
  status: number;
  /** A read the browser made on its own (`isBackgroundRead`). */
  background?: boolean;
}

/**
 * The days a request at `at` counts on in `organization`. A user's request with a person's proof, answered below 400 in
 * a tenant whose kind is counted, waits for the user's first stamp of the day in this process, for `stampWaitMs` at
 * most. Any other request names its day alone and stamps none, as does a read the browser made on its own. A stamp
 * that fails or takes longer leaves the request its day alone, and a late stamp answers the next request.
 *
 * A monitor counts no user for a request answered 400 or above, nor for a read the browser made on its own. A day
 * stamped for one would come back as the next request's day before, a day the monitor holds nothing for.
 */
export const usageDays = async ({ tenant, organization, user, proof, status, background }: UsageScope, at: Date): Promise<UsageDays> => {
  const day = calendarDay(at, organization.timeZone);
  if (background || status >= 400 || !user || !proof || !personProofs.has(proof.type) || !appConfig.tenantKinds[tenant.kind].counted) {
    return { day };
  }

  const opts = { userId: user.id, organizationId: organization.id, day };
  const key = `${opts.userId}:${opts.organizationId}:${day}`;
  let before: DaysBefore | null | undefined;
  const stamp = answered.load(key, () =>
    stampActiveDays({ var: { db: baseDb } }, opts).catch((err) => {
      log.warn('Active days stamp failed', { userId: opts.userId, organizationId: opts.organizationId, err });
      answered.set(key, null, retryMs);
      return undefined;
    }),
  );
  await withinTimeout(
    stamp.then((answer) => {
      before = answer;
    }),
    stampWaitMs,
  );
  return { day, ...before };
};
