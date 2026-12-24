// review:unreviewed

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

const dayMs = 24 * 60 * 60 * 1000;
const retryMs = 60 * 1000;

/** A user's last active day and the active day before it, each `YYYY-MM-DD`. */
export interface ActiveDays {
  last: string;
  /** Null until a second active day. */
  previous: string | null;
}

/** The day-before value for a user with no earlier active day. */
export const noDayBefore = 'none';

/** Each is a `YYYY-MM-DD`, `noDayBefore`, or absent when unknown; `previousProjectDay` spans all organizations. */
interface DaysBefore {
  previousDay?: string;
  previousProjectDay?: string;
}

/** A request's calendar day in its organization, `YYYY-MM-DD`, with each known day before it. */
export interface UsageDays extends DaysBefore {
  day: string;
}

/** The proofs a person acts with: an API key acts for a service account. */
const personProofs = new Set<ProofType>(['session', 'access_token']);

/**
 * Applies `day` to the stored pair; a stamp relies on the written pair yielding the same `previousDay`.
 * @returns `previousDay`: a day, `noDayBefore` or absent when unknown; `write`: the pair to store, absent if unchanged.
 */
export const nextActiveDays = (stored: ActiveDays | undefined, day: string): { previousDay?: string; write?: ActiveDays } => {
  if (!stored) return { previousDay: noDayBefore, write: { last: day, previous: null } };
  if (stored.last < day) return { previousDay: stored.last, write: { last: day, previous: stored.last } };
  if (stored.last === day) return { previousDay: stored.previous ?? noDayBefore };
  return {};
};

/** One formatter per zone: building one costs far more than formatting with it. */
const dayFormats = new Map<string, Intl.DateTimeFormat>();

const dayFormat = (timeZone: string): Intl.DateTimeFormat =>
  dayFormats.getOrInsertComputed(timeZone, () => {
    try {
      return new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' });
    } catch {
      return dayFormat('UTC');
    }
  });

/** The calendar day `at` falls on in `timeZone`, `YYYY-MM-DD`; UTC for a missing or unknown zone. */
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
 * Stamps `day` on both user pairs and returns prior active days from the locked rows.
 * @returns Prior active days, each absent when unknown.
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

/** Caches null after a failed stamp: a database fault adds no statement per request. */
const stampCache = new TTLCache<DaysBefore | null>({ maxEntries: 50_000, defaultTtlMs: dayMs });

interface UsageRequest {
  tenant: Pick<TenantModel, 'kind'>;
  organization: { id: string; timeZone: string | null };
  user?: { id: string };
  proof?: { type: ProofType };
  /** The status a request counts by: the response's, or behind a redirect the rejection's. */
  status: number;
  /** A read the browser made on its own (`isBackgroundRead`). */
  background?: boolean;
}

/**
 * Returns active days for a request at `at`. The first request of a day starts stamping asynchronously and returns only `day`.
 * Requests of a status >= 400 and background reads do not stamp.
 */
export const usageDays = ({ tenant, organization, user, proof, status, background }: UsageRequest, at: Date): UsageDays => {
  const day = calendarDay(at, organization.timeZone);
  if (background || status >= 400 || !user || !proof || !personProofs.has(proof.type) || !appConfig.tenantKinds[tenant.kind].counted) {
    return { day };
  }

  const opts = { userId: user.id, organizationId: organization.id, day };
  const key = `${opts.userId}:${opts.organizationId}:${day}`;
  const before = stampCache.get(key);
  if (before !== undefined) return { day, ...before };

  void stampCache.load(key, () =>
    stampActiveDays({ var: { db: baseDb } }, opts).catch((err) => {
      log.warn('Active days stamp failed', { userId: opts.userId, organizationId: opts.organizationId, err });
      stampCache.set(key, null, retryMs);
      return undefined;
    }),
  );
  return { day };
};
