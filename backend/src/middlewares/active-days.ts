import { sql } from 'drizzle-orm';
import { appConfig } from 'shared';
import type { DbContext } from '#/core/context';
import { baseDb } from '#/db/db';
import { TTLCache } from '#/lib/ttl-cache';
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
 * The user's active day before a request's day in its organization and in any organization: each a `YYYY-MM-DD` or
 * `noDayBefore`. Known for both or for neither.
 */
interface DaysBefore {
  previousDay: string;
  previousProjectDay: string;
}

/** The days a request counts on: its calendar day in the organization, `YYYY-MM-DD`, and the days before it when known. */
export interface UsageDays {
  day: string;
  /** Absent without a user, in a tenant kind not counted, and when unknown: a failed or late stamp, a stored day after `day`. */
  before?: DaysBefore;
}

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
 * @returns The days before `day`; null when either is unknown.
 */
export const stampActiveDays = async (ctx: DbContext, { userId, organizationId, day }: StampOpts): Promise<DaysBefore | null> => {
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
  if (!left) return null;
  const previousDay = nextActiveDays({ last: left.last, previous: left.previous }, day).previousDay;
  const previousProjectDay = nextActiveDays({ last: left.userLast, previous: left.userPrevious }, day).previousDay;
  return previousDay && previousProjectDay ? { previousDay, previousProjectDay } : null;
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

/**
 * The days a request at `at` counts on in `organization`. A request with a user in a tenant whose kind is counted
 * waits for the user's first stamp of the day in this process, for `stampWaitMs` at most. A stamp that fails or takes
 * longer, and a tenant kind that is not counted, leave the request its day alone. A late stamp answers the next request.
 */
export const usageDays = async (
  { tenant, organization, user }: { tenant: Pick<TenantModel, 'kind'>; organization: { id: string; timeZone: string | null }; user?: { id: string } },
  at: Date,
): Promise<UsageDays> => {
  const day = calendarDay(at, organization.timeZone);
  if (!user || !appConfig.tenantKinds[tenant.kind].counted) return { day };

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
  return before ? { day, before } : { day };
};
