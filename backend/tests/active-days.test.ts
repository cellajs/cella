// review:unreviewed

import { context, TraceFlags, trace } from '@opentelemetry/api';
import { and, eq, sql } from 'drizzle-orm';
import { getAttachment, listAttachments } from 'sdk';
import { createOtelSDK } from 'shared/telemetry/otel';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { baseDb } from '#/db/db';
import { type ActiveDays, calendarDay, nextActiveDays, noDayBefore, stampActiveDays, usageDays } from '#/middlewares/active-days';
import type { ProofType } from '#/modules/activities/activities-db';
import { activeDaysTable } from '#/modules/actors/active-days-db';
import { actorsTable } from '#/modules/actors/actors-db';
import { membershipsTable } from '#/modules/memberships/memberships-db';
import { log } from '#/utils/logger';
import { adminRole, collectingExporter, defaultHeaders, type ExportedSpan, memberRole } from './fixtures';
import { createOrganizationAdminUser, createTestOrganization, createTestSession, insertOrgMembership } from './helpers';
import { bearerHeaders, serviceAccountWithKey } from './oauth-helpers';
import { createFactorOrgUser } from './security/helpers';
import { createAppClient } from './test-client';
import { clearDatabase } from './test-utils';

afterEach(async () => {
  vi.restoreAllMocks();
  await clearDatabase();
});

/** Every request of a day, in any process, names the same active day before; `sends` absent means unknown. */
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

  // A process that reads the pair after another process's write that day answers as the writer did.
  it.each(cases)('answers $name alike from the pair its write leaves', ({ day, sends, stores }) => {
    expect(nextActiveDays(stores, day).previousDay).toBe(sends);
  });
});

// A null zone and a zone the runtime does not know read as UTC.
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

/** A member and their organization; `stored` seeds both the organization's pair and the user's pair. */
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

    expect(await stampActiveDays(ctx, { userId, organizationId, day })).toEqual({ previousDay: sends, previousProjectDay: sends });
    expect(await storedPairs(userId, organizationId)).toEqual({ organization: stores, user: stores });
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

  /** A span that names no day before counts nowhere: the monitor reads the day before from its own rows. */
  const timesCounted = (spans: { day: string; previousDay?: string }[], from: string) =>
    spans.filter(({ day, previousDay }) => day >= from && previousDay && (previousDay === noDayBefore || previousDay < from)).length;

  it.each([
    ['the earlier day first', '2026-12-01', '2026-12-02', { last: '2026-12-02', previous: '2026-12-01' }],
    ['the later day first', '2026-12-02', '2026-12-01', { last: '2026-12-02', previous: '2026-08-01' }],
  ])('counts a user once whose stamps of two days run at once, %s', async (_name, firstDay, secondDay, stores) => {
    const { userId, organizationId } = await seed({ last: '2026-08-01', previous: null });
    const [first, second] = await stampAtOnce({ userId, organizationId }, firstDay, secondDay);

    const spans = [
      { day: firstDay, ...first },
      { day: secondDay, ...second },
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
  const request = (
    { userId, organizationId }: { userId: string; organizationId: string },
    { kind = 'live', proof = 'session', timeZone = null }: { kind?: 'live' | 'test'; proof?: ProofType; timeZone?: string | null } = {},
  ) => ({
    tenant: { kind },
    organization: { id: organizationId, timeZone },
    user: { id: userId },
    proof: { type: proof },
    status: 200,
  });

  it.each([
    ['in a tenant whose kind is not counted', { kind: 'test' }],
    ['for an API key', { proof: 'api_key' }],
  ] as const)('names the day alone %s, and stamps none', async (_name, scope) => {
    const seeded = await seed();

    expect(usageDays(request(seeded, scope), at)).toEqual({ day: '2026-12-02' });
    expect(await storedPairs(seeded.userId, seeded.organizationId)).toEqual({ organization: undefined, user: { last: null, previous: null } });
  });

  // A request in a zone ahead moves the user's pair to a day the organization behind has not reached.
  it("names the organization's day before alone when the user was last active on a later day in another zone", async () => {
    const ahead = await seed({ last: '2026-12-01', previous: null });
    const behind = { userId: ahead.userId, organizationId: (await createTestOrganization()).id };
    await baseDb.insert(activeDaysTable).values({ ...behind, lastDay: '2026-11-30' });

    await vi.waitFor(() =>
      expect(usageDays(request(ahead, { timeZone: 'Pacific/Kiritimati' }), at)).toEqual({
        day: '2026-12-03',
        previousDay: '2026-12-01',
        previousProjectDay: '2026-12-01',
      }),
    );
    await vi.waitFor(() =>
      expect(usageDays(request(behind, { timeZone: 'America/Los_Angeles' }), at)).toEqual({ day: '2026-12-02', previousDay: '2026-11-30' }),
    );
    expect(await storedPairs(behind.userId, behind.organizationId)).toEqual({
      organization: { last: '2026-12-02', previous: '2026-11-30' },
      user: { last: '2026-12-03', previous: '2026-12-01' },
    });
  });

  it('names the day alone after a failed stamp, and stamps no second time', async () => {
    const seeded = await seed({ last: '2026-12-01', previous: null });
    const execute = vi.spyOn(baseDb, 'execute').mockRejectedValueOnce(new Error('database away'));
    const warn = vi.spyOn(log, 'warn').mockImplementation(() => {});

    expect(usageDays(request(seeded), at)).toEqual({ day: '2026-12-02' });
    await vi.waitFor(() => expect(warn).toHaveBeenCalledOnce());
    expect(usageDays(request(seeded), at)).toEqual({ day: '2026-12-02' });
    expect(execute).toHaveBeenCalledOnce();
  });

  // A membership write holds the user's actors row until commit: the stamp waits on that lock, a response never does.
  it('names the day alone while a row lock holds the stamp, and the days once the stamp is done', async () => {
    const seeded = await seed({ last: '2026-12-01', previous: null });

    await baseDb.transaction(async (tx) => {
      await tx.update(actorsTable).set({ bindingsVersion: sql`gen_random_uuid()` }).where(eq(actorsTable.id, seeded.userId));
      expect(usageDays(request(seeded), at)).toEqual({ day: '2026-12-02' });
    });

    const answer = { day: '2026-12-02', previousDay: '2026-12-01', previousProjectDay: '2026-12-01' };
    await vi.waitFor(() => expect(usageDays(request(seeded), at)).toEqual(answer));
  });
});

describe('a request span', async () => {
  const exported: ExportedSpan[] = [];
  const otel = createOtelSDK({ service: { name: 'test-api' }, traceExporter: collectingExporter(exported) });
  const call = await createAppClient();

  beforeAll(() => otel.start());
  afterAll(() => otel.shutdown());

  // A parent span that is not sampled leaves the request's own span recording nothing.
  const unsampled = trace.wrapSpanContext({ traceId: '1'.repeat(32), spanId: '2'.repeat(16), traceFlags: TraceFlags.NONE });
  const unrecorded = <T>(send: () => Promise<T>) => context.with(trace.setSpan(context.active(), unsampled), send);

  /** The UTC days before and after `send`: the request's span names one of them. */
  const daysAround = async (send: () => Promise<{ response: Response }>, status = 200) => {
    const days = [calendarDay(new Date(), 'UTC')];
    expect((await send()).response.status).toBe(status);
    return [...days, calendarDay(new Date(), 'UTC')];
  };

  const spansIn = async (organizationId: string) => {
    await otel.tracerProvider?.forceFlush();
    return exported.filter((span) => span.attributes['organization.id'] === organizationId);
  };

  /** Sends until a span names `daysBefore`: a day's first request starts the stamp and names the day alone. */
  const sendUntilNamed = (send: () => Promise<unknown>, organizationId: string, daysBefore: Record<string, string>) =>
    vi.waitFor(async () => {
      await send();
      expect((await spansIn(organizationId)).at(-1)?.attributes).toMatchObject(daysBefore);
    });

  it('stamps a day only where the span records, and names the days from the next request on', async () => {
    const stored = { last: '2020-01-02', previous: '2020-01-01' };
    const { user, organization } = await seed(stored, { timeZone: 'UTC' });
    const path = { tenantId: organization.tenantId, organizationId: organization.id };
    const headers = { ...defaultHeaders, Cookie: await createTestSession(user) };

    await unrecorded(() => call(listAttachments, { path, headers }));
    expect(await storedPairs(user.id, organization.id)).toEqual({ organization: stored, user: stored });

    const days = await daysAround(() => call(listAttachments, { path, headers }));
    const spans = await spansIn(organization.id);
    expect(spans).toHaveLength(1);
    expect(days).toContain(spans[0].attributes['usage.day']);
    expect(spans[0].attributes['usage.previous_day']).toBeUndefined();
    await sendUntilNamed(() => call(listAttachments, { path, headers }), organization.id, {
      'usage.previous_day': '2020-01-02',
      'usage.previous_project_day': '2020-01-02',
    });
  });

  // The guards pass and the path's validation throws a 400, the lowest status a monitor counts as no usage.
  it('names the day alone for a refused request and stamps none, and a later request names the day before', async () => {
    const stored = { last: '2020-01-02', previous: '2020-01-01' };
    const { user, organization } = await seed(stored, { timeZone: 'UTC' });
    const path = { tenantId: organization.tenantId, organizationId: organization.id };
    const headers = { ...defaultHeaders, Cookie: await createTestSession(user) };

    const refusedDays = await daysAround(() => call(getAttachment, { path: { ...path, attachmentId: 'not-an-id' }, headers }), 400);
    expect(await storedPairs(user.id, organization.id)).toEqual({ organization: stored, user: stored });

    await sendUntilNamed(() => call(listAttachments, { path, headers }), organization.id, {
      'usage.previous_day': '2020-01-02',
      'usage.previous_project_day': '2020-01-02',
    });
    const refused = (await spansIn(organization.id)).find((span) => span.attributes['http.response.status_code'] === 400);
    expect(refusedDays).toContain(refused?.attributes['usage.day']);
    expect(refused?.attributes['usage.previous_day']).toBeUndefined();
    expect(refused?.attributes['usage.previous_project_day']).toBeUndefined();
  });

  // A monitor counts a user active through a person's proof alone.
  it('names the day alone for a request by an API key, and stamps none', async () => {
    const organization = await createTestOrganization({ timeZone: 'UTC' });
    const path = { tenantId: organization.tenantId, organizationId: organization.id };
    const key = await unrecorded(async () => {
      const admin = await createFactorOrgUser(call, organization.tenantId, organization.id, 'key-admin', adminRole);
      return serviceAccountWithKey(organization, admin.sessionCookie);
    });

    const days = await daysAround(() => call(listAttachments, { path, headers: bearerHeaders(key.clientSecret) }));
    const spans = await spansIn(organization.id);
    expect(spans).toHaveLength(1);
    expect(spans[0].attributes['proof.type']).toBe('api_key');
    expect(days).toContain(spans[0].attributes['usage.day']);
    expect(spans[0].attributes['usage.previous_day']).toBeUndefined();
    expect(spans[0].attributes['usage.previous_project_day']).toBeUndefined();

    expect(await baseDb.select().from(activeDaysTable).where(eq(activeDaysTable.organizationId, organization.id))).toEqual([]);
    const [account] = await baseDb
      .select({ last: actorsTable.lastActiveDay, previous: actorsTable.previousActiveDay })
      .from(actorsTable)
      .where(eq(actorsTable.id, key.clientId));
    expect(account).toEqual({ last: null, previous: null });
  });
});
