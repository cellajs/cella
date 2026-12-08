import { and, eq, inArray, like, sql } from 'drizzle-orm';
import { appConfig } from 'shared';
import { generateId } from 'shared/utils/entity-id';
import { nanoid } from 'shared/utils/nanoid';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { rateLimitsTable } from '#/middlewares/rate-limiter/rate-limits-db';
import { buildInsertableProduct } from '#/mocks';
import { actorsTable } from '#/modules/actors/actors-db';
import { attachmentsTable } from '#/modules/attachment/attachment-db';
import { devicesTable } from '#/modules/auth/core/devices/devices-db';
import { sessionsTable } from '#/modules/auth/core/sessions/sessions-db';
import { tokensTable } from '#/modules/auth/core/tokens/tokens-db';
import { connectionsTable } from '#/modules/connections/connections-db';
import { invitationsTable } from '#/modules/memberships/invitations-db';
import { membershipsTable } from '#/modules/memberships/memberships-db';
import { oidcPayloadsTable } from '#/modules/oauth-server/oidc-payloads-db';
import { pushSubscriptionsTable } from '#/modules/push/push-subscription-db';
import { requestsTable } from '#/modules/requests/requests-db';
import { identitiesTable } from '#/modules/user/identities-db';
import { hashDeviceIdForUser } from '#/utils/hash-pii';
import { unreferencedBatchSql } from '../scripts/migrations/10-retention.migration';
import { memberRole } from './fixtures';
import { createTestOrganization, createTestUser, adminDb as db, insertTestSession, insertTestToken } from './helpers';
import { cleanupEntityHierarchy, insertAttachmentRow, seedAttachmentHome } from './hierarchy-helpers';
import { clearDatabase } from './test-utils';

const { retention } = appConfig;
const day = 86_400_000;
const ago = (days: number) => new Date(Date.now() - days * day);
// A day either side of the line, so a slow run never crosses it.
const inside = (period: number) => ago(period - 1);
const outside = (period: number) => ago(period + 1);

/** The ids a rule must keep and the ids it must remove, read back after the run. */
interface RuleCase {
  rule: string;
  remaining: () => Promise<string[]>;
  kept: string[];
  removed: string[];
}

/**
 * Every row rule of `apply_retention()`: a row just inside its period stays, one just outside goes. Each rule is checked
 * against rows, under the admin role the retention job runs it as: the procedure deletes personal data nothing can
 * bring back.
 */
describe('apply_retention() row rules', () => {
  const cases: RuleCase[] = [];
  const cleanups: (() => Promise<void>)[] = [];

  beforeAll(async () => {
    const user = await createTestUser('retention-rules@example.com');
    const crowded = await createTestUser('retention-cap@example.com');
    const organization = await createTestOrganization();

    const sessions = {
      gone: await insertTestSession(user, { expiresInMs: -(retention.sessionDaysAfterExpiry + 1) * day }),
      kept: await insertTestSession(user, { expiresInMs: -(retention.sessionDaysAfterExpiry - 1) * day }),
    };
    cases.push({
      rule: 'sessions',
      remaining: async () =>
        (await db.select({ id: sessionsTable.id }).from(sessionsTable).where(eq(sessionsTable.userId, user.id))).map((row) => row.id),
      kept: [sessions.kept.id],
      removed: [sessions.gone.id],
    });

    const tokens = {
      gone: (await insertTestToken('magic', user, { expiresInMs: -(retention.tokenDaysAfterExpiry + 1) * day })).row,
      kept: (await insertTestToken('magic', user, { expiresInMs: -(retention.tokenDaysAfterExpiry - 1) * day })).row,
    };
    cases.push({
      rule: 'tokens',
      remaining: async () => (await db.select({ id: tokensTable.id }).from(tokensTable).where(eq(tokensTable.userId, user.id))).map((row) => row.id),
      kept: [tokens.kept.id],
      removed: [tokens.gone.id],
    });

    const device = (userId: string, lastSignIn: Date) => {
      const deviceIdHash = hashDeviceIdForUser(nanoid(24), userId);
      return db
        .insert(devicesTable)
        .values({ userId, deviceIdHash, createdAt: lastSignIn.toISOString(), lastSignInAt: lastSignIn.toISOString() })
        .then(() => deviceIdHash);
    };
    const devicesOf = (userId: string) => async () =>
      (await db.select({ hash: devicesTable.deviceIdHash }).from(devicesTable).where(eq(devicesTable.userId, userId))).map((row) => row.hash);
    const signedInLongAgo = {
      gone: await device(user.id, outside(retention.deviceDaysSinceSignIn)),
      kept: await device(user.id, inside(retention.deviceDaysSinceSignIn)),
    };
    cases.push({ rule: 'devices since sign-in', remaining: devicesOf(user.id), kept: [signedInLongAgo.kept], removed: [signedInLongAgo.gone] });
    // Minutes apart and recent: only the cap decides, and the two least recently signed in from go.
    const crowdedDevices: string[] = [];
    for (let i = 0; i < appConfig.maxDevicesPerUser + 2; i++) crowdedDevices.push(await device(crowded.id, new Date(Date.now() - i * 60_000)));
    cases.push({
      rule: 'devices per user',
      remaining: devicesOf(crowded.id),
      kept: crowdedDevices.slice(0, appConfig.maxDevicesPerUser),
      removed: crowdedDevices.slice(appConfig.maxDevicesPerUser),
    });

    const payload = (expiresAt: Date | null, consumedAt: Date | null) => {
      const id = `retention-${nanoid(12)}`;
      return db
        .insert(oidcPayloadsTable)
        .values({ id, type: 'Grant', payload: {}, expiresAt: expiresAt?.toISOString() ?? null, consumedAt: consumedAt?.toISOString() ?? null })
        .then(() => id);
    };
    const soon = new Date(Date.now() + day);
    const payloads = {
      expired: await payload(ago(1), null),
      usedLongAgo: await payload(soon, outside(retention.oidcPayloadDaysAfterUse)),
      usedRecently: await payload(soon, inside(retention.oidcPayloadDaysAfterUse)),
      open: await payload(null, null),
    };
    cases.push({
      rule: 'oidc payloads',
      remaining: async () =>
        (await db.select({ id: oidcPayloadsTable.id }).from(oidcPayloadsTable).where(like(oidcPayloadsTable.id, 'retention-%'))).map((row) => row.id),
      kept: [payloads.usedRecently, payloads.open],
      removed: [payloads.expired, payloads.usedLongAgo],
    });

    const request = async (kind: 'contact' | 'waitlist' | 'info', createdAt: Date) => {
      const id = generateId();
      await db.insert(requestsTable).values({ id, kind, email: `${id}@retention.test`, message: 'hello', createdAt: createdAt.toISOString() });
      return id;
    };
    const requests = {
      oldContact: await request('contact', outside(retention.requestDays)),
      recentContact: await request('contact', inside(retention.requestDays)),
      oldWaitlist: await request('waitlist', outside(retention.requestDays)),
      oldInfo: await request('info', outside(retention.requestDays)),
    };
    cases.push({
      rule: 'requests',
      remaining: async () =>
        (
          await db
            .select({ id: requestsTable.id })
            .from(requestsTable)
            .where(inArray(requestsTable.id, Object.values(requests)))
        ).map((row) => row.id),
      kept: [requests.recentContact],
      removed: [requests.oldContact, requests.oldWaitlist, requests.oldInfo],
    });

    type InvitationAt = { at?: Date; mailedAt?: Date; updatedAt?: Date };
    const invitation = async (status: 'held' | 'pending' | 'declined', { at, mailedAt, updatedAt }: InvitationAt = {}) => {
      const id = generateId();
      await db.insert(invitationsTable).values({
        id,
        email: `${id}@retention.test`,
        channelId: organization.id,
        organizationId: organization.id,
        tenantId: organization.tenantId,
        channelType: 'organization' as const,
        role: memberRole,
        status,
        statusChangedAt: (at ?? ago(1000)).toISOString(),
        declinedAt: status === 'declined' ? (at?.toISOString() ?? null) : null,
        createdBy: user.id,
        createdAt: ago(1000).toISOString(),
        mailedAt: mailedAt?.toISOString() ?? null,
        ...(updatedAt && { updatedAt: updatedAt.toISOString(), updatedBy: user.id }),
      });
      return id;
    };
    const invitations = {
      declinedPastHold: await invitation('declined', { at: outside(retention.declinedInvitationHoldDays) }),
      declinedInHold: await invitation('declined', { at: inside(retention.declinedInvitationHoldDays) }),
      // The invitee's resend from its link extends nothing; a manager's resend, which stamps it, does.
      resentFromLink: await invitation('pending', { at: outside(retention.invitationDays), mailedAt: inside(retention.invitationDays) }),
      resentByManager: await invitation('pending', {
        at: outside(retention.invitationDays),
        mailedAt: inside(retention.invitationDays),
        updatedAt: inside(retention.invitationDays),
      }),
      // Made long ago in a draft, released by its publish lately.
      releasedRecently: await invitation('pending', { at: inside(retention.invitationDays) }),
      neverMailed: await invitation('pending'),
      held: await invitation('held'),
    };
    cases.push({
      rule: 'invitations',
      remaining: async () =>
        (await db.select({ id: invitationsTable.id }).from(invitationsTable).where(eq(invitationsTable.organizationId, organization.id))).map(
          (row) => row.id,
        ),
      kept: [invitations.declinedInHold, invitations.releasedRecently, invitations.resentByManager, invitations.held],
      removed: [invitations.declinedPastHold, invitations.resentFromLink, invitations.neverMailed],
    });

    // `newest` holds the organization's latest position and goes all the same: a rebuild that regresses the counter moves the generation.
    const plan = await seedAttachmentHome({ id: organization.id, tenantId: organization.tenantId }, user.id);
    cleanups.push(() => cleanupEntityHierarchy(db, plan));
    const attachment = async (deletedAt: Date | null, seq: number) => {
      const id = generateId();
      const row = { id, tenantId: organization.tenantId, ...plan.channelIdColumns, keys: {}, createdBy: user.id, updatedBy: null, seq };
      await insertAttachmentRow(buildInsertableProduct('attachment', { ...row, deletedAt: deletedAt?.toISOString() ?? null, deletedBy: null }, id));
      return id;
    };
    const tombstones = {
      expired: await attachment(outside(retention.deletedItemsDays), 5),
      recent: await attachment(inside(retention.deletedItemsDays), 6),
      newest: await attachment(outside(retention.deletedItemsDays), 100),
      live: await attachment(null, 7),
    };
    cases.push({
      rule: 'tombstones',
      remaining: async () =>
        (
          await db
            .select({ id: attachmentsTable.id })
            .from(attachmentsTable)
            .where(inArray(attachmentsTable.id, Object.values(tombstones)))
        ).map((row) => row.id),
      kept: [tombstones.recent, tombstones.live],
      removed: [tombstones.expired, tombstones.newest],
    });
    cleanups.push(async () => {
      await db.delete(attachmentsTable).where(inArray(attachmentsTable.id, Object.values(tombstones)));
    });

    const limits = { gone: `retention-test:${nanoid(8)}`, kept: `retention-test:${nanoid(8)}` };
    await db.insert(rateLimitsTable).values([
      { key: limits.gone, points: 1, expire: outside(retention.rateLimitDaysAfterWindow) },
      { key: limits.kept, points: 1, expire: inside(retention.rateLimitDaysAfterWindow) },
    ]);
    cases.push({
      rule: 'rate limits',
      remaining: async () =>
        (await db.select({ key: rateLimitsTable.key }).from(rateLimitsTable).where(like(rateLimitsTable.key, 'retention-test:%'))).map(
          (row) => row.key,
        ),
      kept: [limits.kept],
      removed: [limits.gone],
    });

    const subscription = async (lastSeenAt: Date, createdAt: Date, userId = user.id) => {
      const id = generateId();
      await db.insert(pushSubscriptionsTable).values({
        id,
        userId,
        endpoint: `https://push.retention.test/${id}`,
        p256dh: 'key',
        auth: 'secret',
        lastSeenAt: lastSeenAt.toISOString(),
        createdAt: createdAt.toISOString(),
      });
      return id;
    };
    const period = retention.pushSubscriptionDaysUnseen;
    const subscriptions = {
      unseen: await subscription(outside(period), ago(period * 2)),
      seen: await subscription(inside(period), ago(period * 2)),
    };
    cases.push({
      rule: 'push subscriptions',
      remaining: async () =>
        (await db.select({ id: pushSubscriptionsTable.id }).from(pushSubscriptionsTable).where(eq(pushSubscriptionsTable.userId, user.id))).map(
          (row) => row.id,
        ),
      kept: [subscriptions.seen],
      removed: [subscriptions.unseen],
    });
    // Minutes apart and recent: only the cap decides, and the two least recently seen go.
    const crowdedSubscriptions: string[] = [];
    for (let i = 0; i < appConfig.maxPushSubscriptionsPerUser + 2; i++) {
      crowdedSubscriptions.push(await subscription(new Date(Date.now() - i * 60_000), ago(1), crowded.id));
    }
    cases.push({
      rule: 'push subscriptions per user',
      remaining: async () =>
        (await db.select({ id: pushSubscriptionsTable.id }).from(pushSubscriptionsTable).where(eq(pushSubscriptionsTable.userId, crowded.id))).map(
          (row) => row.id,
        ),
      kept: crowdedSubscriptions.slice(0, appConfig.maxPushSubscriptionsPerUser),
      removed: crowdedSubscriptions.slice(appConfig.maxPushSubscriptionsPerUser),
    });

    // An account an LTI member import made goes once nothing holds it; one that signed in, holds a membership, is
    // younger than the period or belongs to a live connection stays.
    const [liveConnection] = await db
      .insert(connectionsTable)
      .values({
        tenantId: organization.tenantId,
        kind: 'lti',
        issuer: 'https://lms.retention.test',
        clientId: nanoid(8),
        name: 'lms',
        status: 'active',
        privateJwk: 'a key the check needs, never decrypted',
      })
      .returning();
    const ltiAccount = async ({ at, launched, connectionId, member }: { at: Date; launched?: boolean; connectionId?: string; member?: boolean }) => {
      const account = await createTestUser(`${nanoid(10)}@retention.test`);
      const lastSignInAt = launched ? at.toISOString() : null;
      await db.insert(identitiesTable).values({
        userId: account.id,
        kind: 'lti',
        tenantId: organization.tenantId,
        provider: 'https://lms.retention.test',
        subject: nanoid(10),
        email: null,
        connectionId: connectionId ?? null,
        lastSignInAt,
        createdAt: at.toISOString(),
      });
      if (launched) await db.update(actorsTable).set({ lastSignInAt }).where(eq(actorsTable.id, account.id));
      if (member) {
        await db.insert(membershipsTable).values({
          tenantId: organization.tenantId,
          organizationId: organization.id,
          channelType: 'organization',
          channelId: organization.id,
          userId: account.id,
          role: memberRole,
          displayOrder: 1,
        });
      }
      return account.id;
    };
    const ltiAccounts = {
      unheld: await ltiAccount({ at: outside(retention.unlaunchedLtiAccountDays) }),
      recent: await ltiAccount({ at: inside(retention.unlaunchedLtiAccountDays) }),
      launched: await ltiAccount({ at: outside(retention.unlaunchedLtiAccountDays), launched: true }),
      member: await ltiAccount({ at: outside(retention.unlaunchedLtiAccountDays), member: true }),
      connected: await ltiAccount({ at: outside(retention.unlaunchedLtiAccountDays), connectionId: liveConnection.id }),
    };
    cases.push({
      rule: 'unlaunched LTI accounts',
      remaining: async () =>
        (
          await db
            .select({ id: actorsTable.id })
            .from(actorsTable)
            .where(inArray(actorsTable.id, Object.values(ltiAccounts)))
        ).map((row) => row.id),
      kept: [ltiAccounts.recent, ltiAccounts.launched, ltiAccounts.member, ltiAccounts.connected],
      removed: [ltiAccounts.unheld],
    });

    await db.execute(sql`CALL apply_retention()`);
  });

  afterAll(async () => {
    await db.delete(rateLimitsTable).where(and(like(rateLimitsTable.key, 'retention-test:%')));
    await db.delete(oidcPayloadsTable).where(like(oidcPayloadsTable.id, 'retention-%'));
    await db.delete(requestsTable).where(like(requestsTable.email, '%@retention.test'));
    for (const cleanup of cleanups.reverse()) await cleanup();
    await clearDatabase();
  });

  it('keeps every row inside its period and removes every row past it', async () => {
    for (const { rule, remaining, kept, removed } of cases) {
      const ids = await remaining();
      expect(ids, rule).toEqual(expect.arrayContaining(kept));
      for (const id of removed) expect(ids, rule).not.toContain(id);
    }
  });
});

/**
 * The rule of an owned embedding (`appConfig.productEmbeddings`), which the template declares none of: the statement
 * the procedure runs for one, against a host table of this test. It soft-deletes files, so it is checked against rows.
 */
describe('apply_retention() collection of unreferenced owned rows', () => {
  const rule = {
    table: 'attachments',
    hosts: [
      { table: 'retention_test_hosts', column: 'files', isArray: true },
      { table: 'retention_test_hosts', column: 'cover_id', isArray: false },
    ],
  };
  const cleanups: (() => Promise<void>)[] = [];

  afterAll(async () => {
    for (const cleanup of cleanups.reverse()) await cleanup();
    await clearDatabase();
  });

  it('soft-deletes a row past its period that no live host of its organization names, and keeps every other', async () => {
    const user = await createTestUser('retention-unreferenced@example.com');
    const organization = await createTestOrganization();
    const elsewhere = await createTestOrganization();
    const plan = await seedAttachmentHome({ id: organization.id, tenantId: organization.tenantId }, user.id);
    cleanups.push(() => cleanupEntityHierarchy(db, plan));

    const attachment = async (createdAt: Date, deletedAt: string | null = null) => {
      const id = generateId();
      const row = { id, tenantId: organization.tenantId, ...plan.channelIdColumns, keys: {}, createdBy: user.id, updatedBy: null };
      const stamps = { createdAt: createdAt.toISOString(), deletedAt, deletedBy: deletedAt ? user.id : null };
      await insertAttachmentRow(buildInsertableProduct('attachment', { ...row, ...stamps }, id));
      return id;
    };
    const old = outside(retention.unreferencedItemsDays);
    const deletedBefore = ago(3).toISOString();
    const rows = {
      named: await attachment(old),
      namedOnce: await attachment(old),
      young: await attachment(inside(retention.unreferencedItemsDays)),
      unnamed: await attachment(old),
      namedByDeletedHost: await attachment(old),
      namedElsewhere: await attachment(old),
      deletedByAPerson: await attachment(old, deletedBefore),
    };
    cleanups.push(async () => {
      await db.delete(attachmentsTable).where(inArray(attachmentsTable.id, Object.values(rows)));
    });

    // A temporary table lives on one connection, which the transaction keeps.
    await db.transaction(async (tx) => {
      await tx.execute(sql`CREATE TEMP TABLE retention_test_hosts
        (organization_id uuid, deleted_at timestamptz, files uuid[], cover_id uuid) ON COMMIT DROP`);
      await tx.execute(sql`INSERT INTO retention_test_hosts (organization_id, deleted_at, files, cover_id) VALUES
        (${organization.id}, NULL, ARRAY[${rows.named}]::uuid[], ${rows.namedOnce}),
        (${organization.id}, now(), ARRAY[${rows.namedByDeletedHost}]::uuid[], NULL),
        (${elsewhere.id}, NULL, ARRAY[${rows.namedElsewhere}]::uuid[], NULL)`);
      await tx.execute(sql.raw(unreferencedBatchSql(rule)));
    });

    const stored = await db
      .select({ id: attachmentsTable.id, deletedAt: attachmentsTable.deletedAt, deletedBy: attachmentsTable.deletedBy, stx: attachmentsTable.stx })
      .from(attachmentsTable)
      .where(inArray(attachmentsTable.id, Object.values(rows)));
    // A tombstone a person made keeps its stamps: a run that moved them would put off its removal night after night.
    const earlier = stored.find((row) => row.id === rows.deletedByAPerson);
    expect(earlier).toMatchObject({ deletedBy: user.id });
    expect(Date.parse(earlier?.deletedAt ?? '')).toBe(Date.parse(deletedBefore));
    const collected = stored.filter((row) => row.deletedAt !== null && row.id !== rows.deletedByAPerson);

    expect(collected.map((row) => row.id).sort()).toEqual([rows.unnamed, rows.namedByDeletedHost, rows.namedElsewhere].sort());
    // Ids of its own: the tab of a row's last writer takes a delete with that writer's ids for an echo.
    for (const row of collected) expect(row.stx).toMatchObject({ sourceId: 'retention' });
  });
});
