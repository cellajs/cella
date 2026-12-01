import { context, TraceFlags, trace } from '@opentelemetry/api';
import { and, eq, sql } from 'drizzle-orm';
import { listAttachments } from 'sdk';
import { createOtelSDK } from 'shared/otel';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { baseDb } from '#/db/db';
import { type ActiveDays, calendarDay, nextActiveDays, noDayBefore, stampActiveDays, usageDays } from '#/middlewares/active-days';
import { activeDaysTable } from '#/modules/actors/active-days-db';
import { actorsTable } from '#/modules/actors/actors-db';
import { membershipsTable } from '#/modules/memberships/memberships-db';
import { log } from '#/utils/logger';
import { collectingExporter, defaultHeaders, type ExportedSpan, memberRole } from './fixtures';
import { createOrganizationAdminUser, createTestOrganization, createTestSession, insertOrgMembership } from './helpers';
import { createAppClient } from './test-client';
import { clearDatabase } from './test-utils';

afterEach(async () => {
  vi.restoreAllMocks();
  await clearDatabase();
});

/**
 * A monitor counts a user once in a range of days by the active day before each one, which every request names: a day,
 * `none`, or nothing when the app does not know. These rows pin the answer that must not depend on which request of a
 * day, or which process, gives it. `sends` absent is unknown.
 */
const cases: { name: string; stored?: ActiveDays; day: string; sends?: string; stores: ActiveDays }[] = [
  { name: 'a first day', day: '2026-12-01', sends: noDayBefore, stores: { last: '2026-12-01', previous: null } },
  {
    name: 'a second request the same day',
    stored: { last: '2026-12-01', previous: null },
    day: '2026-12-01',
    sends: noDayBefore,
    stores: { last: '2026-12-01', previous: null },
  },
  {
    name: 'the next day',
    stored: { last: '2026-12-01', previous: null },
    day: '2026-12-02',
    sends: '2026-12-01',
    stores: { last: '2026-12-02', previous: '2026-12-01' },
  },
  {
    name: 'a second request the next day',
    stored: { last: '2026-12-02', previous: '2026-12-01' },
    day: '2026-12-02',
    sends: '2026-12-01',
    stores: { last: '2026-12-02', previous: '2026-12-01' },
  },
  {
    name: 'a day after a silence',
    stored: { last: '2026-12-02', previous: '2026-12-01' },
    day: '2027-03-15',
    sends: '2026-12-02',
    stores: { last: '2027-03-15', previous: '2026-12-02' },
  },
  {
    name: 'a day that goes backwards',
    stored: { last: '2026-12-02', previous: '2026-12-01' },
    day: '2026-12-01',
    stores: { last: '2026-12-02', previous: '2026-12-01' },
  },
];

describe('nextActiveDays', () => {
  it.each(cases)('answers and stores $name', ({ stored, day, sends, stores }) => {
    const { previousDay, write } = nextActiveDays(stored, day);
    expect(previousDay).toBe(sends);
    expect(write ?? stored).toEqual(stores);
  });

  // A process that reads the pair after another's write of the same day answers as the one that wrote it.
  it.each(cases)('answers $name alike from the pair its write leaves', ({ day, sends, stores }) => {
    expect(nextActiveDays(stores, day).previousDay).toBe(sends);
  });
});

// A missing zone and one the runtime does not know read UTC.
describe('calendarDay', () => {
  it.each([
    ['Europe/Amsterdam', '2026-12-02'],
    ['America/New_York', '2026-12-01'],
    ['Pacific/Kiritimati', '2026-12-02'],
    [null, '2026-12-01'],
    ['Not/AZone', '2026-12-01'],
  ])('reads 23:30 UTC on 1 December in %s as %s', (zone, day) => {
    expect(calendarDay(new Date('2026-12-01T23:30:00Z'), zone)).toBe(day);
  });
});

const ctx = { var: { db: baseDb } };
let email = 0;

/** A member and their organization, with `stored` as both the organization's pair and the user's pair over all organizations. */
const seed = async (stored?: ActiveDays, organizationOverrides?: { timeZone: string }) => {
  const organization = await createTestOrganization(organizationOverrides);
  const user = await createOrganizationAdminUser(`active-days-${email++}@example.com`, organization.id, memberRole, organization.tenantId);
  if (stored) {
    await baseDb
      .insert(activeDaysTable)
      .values({ userId: user.id, organizationId: organization.id, lastDay: stored.last, previousDay: stored.previous });
    await baseDb.update(actorsTable).set({ lastActiveDay: stored.last, previousActiveDay: stored.previous }).where(eq(actorsTable.id, user.id));
  }
  return { user, organization, userId: user.id, organizationId: organization.id };
};

const storedPairs = async (userId: string, organizationId: string) => {
  const [organizationPair] = await baseDb
    .select({ last: activeDaysTable.lastDay, previous: activeDaysTable.previousDay })
    .from(activeDaysTable)
    .where(and(eq(activeDaysTable.userId, userId), eq(activeDaysTable.organizationId, organizationId)));
  const [userPair] = await baseDb
    .select({ last: actorsTable.lastActiveDay, previous: actorsTable.previousActiveDay })
    .from(actorsTable)
    .where(eq(actorsTable.id, userId));
  return { organization: organizationPair, user: userPair };
};

/** Waits until a statement of this database waits on a row lock. */
const waitingOnLock = () =>
  vi.waitFor(
    async () => {
      const { rows } = await baseDb.execute<{ waiting: boolean }>(
        sql`select exists (select 1 from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock') as waiting`,
      );
      expect(rows[0].waiting).toBe(true);
    },
    { timeout: 5_000 },
  );

describe('stampActiveDays', () => {
  it.each(cases)('answers and stores $name in one statement', async ({ stored, day, sends, stores }) => {
    const { userId, organizationId } = await seed(stored);

    expect(await stampActiveDays(ctx, { userId, organizationId, day })).toEqual(sends ? { previousDay: sends, previousProjectDay: sends } : null);
    expect(await storedPairs(userId, organizationId)).toEqual({ organization: stores, user: stores });
  });

  it('names neither day before when one pair lies after the day', async () => {
    const { userId, organizationId } = await seed({ last: '2026-12-01', previous: null });
    await baseDb.update(actorsTable).set({ lastActiveDay: '2026-12-03', previousActiveDay: '2026-12-02' }).where(eq(actorsTable.id, userId));

    expect(await stampActiveDays(ctx, { userId, organizationId, day: '2026-12-02' })).toBeNull();
    expect(await storedPairs(userId, organizationId)).toEqual({
      organization: { last: '2026-12-02', previous: '2026-12-01' },
      user: { last: '2026-12-03', previous: '2026-12-02' },
    });
  });

  /** Two processes: the first stamp holds its row locks in a transaction until the second statement waits on them. */
  const stampAtOnce = async (opts: { userId: string; organizationId: string }, firstDay: string, secondDay: string) => {
    const { first, second } = await baseDb.transaction(async (tx) => {
      const first = await stampActiveDays({ var: { db: tx } }, { ...opts, day: firstDay });
      const second = stampActiveDays(ctx, { ...opts, day: secondDay });
      await waitingOnLock();
      return { first, second };
    });
    return [first, await second] as const;
  };

  it('agrees on a day two processes stamp at once', async () => {
    const { userId, organizationId } = await seed({ last: '2026-12-01', previous: null });
    const answers = await stampAtOnce({ userId, organizationId }, '2026-12-02', '2026-12-02');

    const before = { previousDay: '2026-12-01', previousProjectDay: '2026-12-01' };
    expect(answers).toEqual([before, before]);
    const moved = { last: '2026-12-02', previous: '2026-12-01' };
    expect(await storedPairs(userId, organizationId)).toEqual({ organization: moved, user: moved });
  });

  /**
   * How often the spans count a user in a range from `from`: on a day whose day before is `none` or earlier than
   * `from`. A span that names neither counts nowhere: the monitor reads that day from its own rows.
   */
  const timesCounted = (spans: { day: string; before: { previousDay: string } | null | undefined }[], from: string) =>
    spans.filter(({ day, before }) => day >= from && before && (before.previousDay === noDayBefore || before.previousDay < from)).length;

  it.each([
    ['the earlier day first', '2026-12-01', '2026-12-02', { last: '2026-12-02', previous: '2026-12-01' }],
    ['the later day first', '2026-12-02', '2026-12-01', { last: '2026-12-02', previous: '2026-08-01' }],
  ])('counts a user once whose stamps of two days run at once, %s', async (_name, firstDay, secondDay, stores) => {
    const { userId, organizationId } = await seed({ last: '2026-08-01', previous: null });
    const [first, second] = await stampAtOnce({ userId, organizationId }, firstDay, secondDay);

    const spans = [
      { day: firstDay, before: first },
      { day: secondDay, before: second },
    ];
    for (const from of ['2026-08-02', '2026-12-01', '2026-12-02']) expect(timesCounted(spans, from), `from ${from}`).toBe(1);
    expect(await storedPairs(userId, organizationId)).toEqual({ organization: stores, user: stores });
  });

  it('keeps the pair when a membership ends: a member who returns reads as returning', async () => {
    const { organization, userId, organizationId } = await seed();
    await stampActiveDays(ctx, { userId, organizationId, day: '2026-12-01' });

    await baseDb.delete(membershipsTable).where(eq(membershipsTable.userId, userId));
    await insertOrgMembership(userId, organization, { role: memberRole, displayOrder: 1 });

    expect(await stampActiveDays(ctx, { userId, organizationId, day: '2027-01-10' })).toEqual({
      previousDay: '2026-12-01',
      previousProjectDay: '2026-12-01',
    });
  });
});

describe('usageDays', () => {
  const at = new Date('2026-12-02T12:00:00Z');
  const request = ({ userId, organizationId }: { userId: string; organizationId: string }, kind: 'live' | 'test' = 'live') => ({
    tenant: { kind },
    organization: { id: organizationId, timeZone: null },
    user: { id: userId },
  });

  it('names the day alone in a tenant whose kind is not counted, and stamps none', async () => {
    const seeded = await seed();

    expect(await usageDays(request(seeded, 'test'), at)).toEqual({ day: '2026-12-02' });
    expect(await storedPairs(seeded.userId, seeded.organizationId)).toEqual({ organization: undefined, user: { last: null, previous: null } });
  });

  it('names the day alone when the stamp fails', async () => {
    const seeded = await seed({ last: '2026-12-01', previous: null });
    vi.spyOn(baseDb, 'execute').mockRejectedValueOnce(new Error('database away'));
    vi.spyOn(log, 'warn').mockImplementation(() => {});

    expect(await usageDays(request(seeded), at)).toEqual({ day: '2026-12-02' });
  });

  // A membership write holds the user's actors row until it commits; the first response of the day must not wait for it.
  it('names the day alone while a row lock holds the stamp, and the days once the stamp is done', async () => {
    const seeded = await seed({ last: '2026-12-01', previous: null });

    await baseDb.transaction(async (tx) => {
      await tx.update(actorsTable).set({ bindingsVersion: sql`gen_random_uuid()` }).where(eq(actorsTable.id, seeded.userId));
      const started = Date.now();
      expect(await usageDays(request(seeded), at)).toEqual({ day: '2026-12-02' });
      expect(Date.now() - started).toBeLessThan(1_000);
    });

    const before = { previousDay: '2026-12-01', previousProjectDay: '2026-12-01' };
    await vi.waitFor(async () => expect(await usageDays(request(seeded), at)).toEqual({ day: '2026-12-02', before }));
  });
});

describe('a request span', () => {
  it('stamps a day only where the span records, and names the days on it', async () => {
    const exported: ExportedSpan[] = [];
    const otel = createOtelSDK({ serviceName: 'test-api', traceExporter: collectingExporter(exported), autoInstrumentations: false });
    otel.start();
    const stored = { last: '2020-01-02', previous: '2020-01-01' };
    const { user, organization } = await seed(stored, { timeZone: 'UTC' });
    const path = { tenantId: organization.tenantId, organizationId: organization.id };
    const headers = { ...defaultHeaders, Cookie: await createTestSession(user) };
    const call = await createAppClient();
    let days: string[] = [];

    try {
      // A parent span that is not sampled leaves the request's own span recording nothing.
      const unsampled = trace.wrapSpanContext({ traceId: '1'.repeat(32), spanId: '2'.repeat(16), traceFlags: TraceFlags.NONE });
      await context.with(trace.setSpan(context.active(), unsampled), () => call(listAttachments, { path, headers }));
      expect(await storedPairs(user.id, organization.id)).toEqual({ organization: stored, user: stored });

      days = [calendarDay(new Date(), 'UTC')];
      expect((await call(listAttachments, { path, headers })).response.status).toBe(200);
      days.push(calendarDay(new Date(), 'UTC'));
    } finally {
      await otel.shutdown();
    }

    const spans = exported.filter((span) => span.attributes['organization.id'] === organization.id);
    expect(spans).toHaveLength(1);
    expect(days).toContain(spans[0].attributes['usage.day']);
    expect(spans[0].attributes).toMatchObject({ 'usage.previous_day': '2020-01-02', 'usage.previous_project_day': '2020-01-02' });
  });
});
