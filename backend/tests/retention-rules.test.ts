// review:unreviewed

import { and, eq, inArray, like, ne, sql } from 'drizzle-orm';
import { appConfig, hierarchy } from 'shared';
import { deepHierarchy } from 'shared/testing/deep-fixture';
import { generateId } from 'shared/utils/entity-id';
import { nanoid } from 'shared/utils/nanoid';
import { objectEntries } from 'shared/utils/object-keys';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { quietChannelBatchSql, quietTenantsSql, unreferencedBatchSql } from '#/db/retention-batches';
import { rateLimitsTable } from '#/middlewares/rate-limiter/rate-limits-db';
import { buildInsertableProduct } from '#/mocks';
import { activeDaysTable } from '#/modules/actors/active-days-db';
import { actorsTable } from '#/modules/actors/actors-db';
import { attachmentsTable } from '#/modules/attachment/attachment-db';
import { devicesTable } from '#/modules/auth/core/devices/devices-db';
import { sessionsTable } from '#/modules/auth/core/sessions/sessions-db';
import { tokensTable } from '#/modules/auth/core/tokens/tokens-db';
import { connectionsTable } from '#/modules/connections/connections-db';
import { channelCountersTable } from '#/modules/entities/channel-counters-db';
import { runRetention } from '#/modules/entities/operations/run-retention';
import { invitationsTable } from '#/modules/memberships/invitations-db';
import { type MembershipModel, membershipsTable } from '#/modules/memberships/memberships-db';
import { oidcPayloadsTable } from '#/modules/oauth-server/oidc-payloads-db';
import { organizationsTable } from '#/modules/organization/organization-db';
import { mockOrganization } from '#/modules/organization/organization-mocks';
import { submissionsTable } from '#/modules/submissions/submissions-db';
import { type InsertTenantModel, tenantsTable } from '#/modules/tenants/tenants-db';
import { emailsTable } from '#/modules/user/emails-db';
import { identitiesTable } from '#/modules/user/identities-db';
import { usersTable } from '#/modules/user/user-db';
import { mockUser } from '#/modules/user/user-mocks';
import { insertUsers } from '#/modules/user/user-queries';
import { hashDeviceIdForUser } from '#/utils/hash-pii';
import { memberRole } from './fixtures';
import { createTestOrganization, createTestUser, maintenanceDb as db, grantSystemAdmin, insertTestSession, insertTestToken } from './helpers';
import { cleanupEntityHierarchy, insertAttachmentRow, seedAttachmentHome } from './hierarchy-helpers';
import { clearDatabase } from './test-utils';

const { retention } = appConfig;
const day = 86_400_000;
const ago = (days: number) => new Date(Date.now() - days * day);
// A day either side of the period's boundary: a slow run never crosses it.
const inside = (period: number) => ago(period - 1);
const outside = (period: number) => ago(period + 1);

interface RuleCase {
  rule: string;
  remaining: () => Promise<string[]>;
  kept: string[];
  removed: string[];
}

/** Each rule runs on rows under the retention job's maintenance login: `runRetention()` deletes personal data for good. */
describe('runRetention() row rules', () => {
  const cases: RuleCase[] = [];
  const cleanups: (() => Promise<void>)[] = [];

  beforeAll(async () => {
    const user = await createTestUser('retention-rules@example.com');
    const crowded = await createTestUser('retention-cap@example.com');
    const organization = await createTestOrganization();

    const sessions = {
      gone: await insertTestSession(user, { expiresInMs: -(retention.signInRecordDays + 1) * day }),
      kept: await insertTestSession(user, { expiresInMs: -(retention.signInRecordDays - 1) * day }),
    };
    cases.push({
      rule: 'sessions',
      remaining: async () =>
        (await db.select({ id: sessionsTable.id }).from(sessionsTable).where(eq(sessionsTable.userId, user.id))).map((row) => row.id),
      kept: [sessions.kept.id],
      removed: [sessions.gone.id],
    });

    const tokens = {
      gone: (await insertTestToken('magic', user, { expiresInMs: -(retention.signInRecordDays + 1) * day })).row,
      kept: (await insertTestToken('magic', user, { expiresInMs: -(retention.signInRecordDays - 1) * day })).row,
      // A hand-over record goes at its expiry
      handedOver: (await insertTestToken('lti-handoff', user, { expiresInMs: -60_000, email: null, organizationId: organization.id })).row,
    };
    cases.push({
      rule: 'tokens',
      remaining: async () => (await db.select({ id: tokensTable.id }).from(tokensTable).where(eq(tokensTable.userId, user.id))).map((row) => row.id),
      kept: [tokens.kept.id],
      removed: [tokens.gone.id, tokens.handedOver.id],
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
      gone: await device(user.id, outside(retention.deviceDays)),
      kept: await device(user.id, inside(retention.deviceDays)),
    };
    cases.push({ rule: 'devices since sign-in', remaining: devicesOf(user.id), kept: [signedInLongAgo.kept], removed: [signedInLongAgo.gone] });
    // Recent sign-ins minutes apart: only the cap decides which devices go.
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
      usedLongAgo: await payload(soon, outside(retention.signInRecordDays)),
      usedRecently: await payload(soon, inside(retention.signInRecordDays)),
      open: await payload(null, null),
    };
    cases.push({
      rule: 'oidc payloads',
      remaining: async () =>
        (await db.select({ id: oidcPayloadsTable.id }).from(oidcPayloadsTable).where(like(oidcPayloadsTable.id, 'retention-%'))).map((row) => row.id),
      kept: [payloads.usedRecently, payloads.open],
      removed: [payloads.expired, payloads.usedLongAgo],
    });

    const submission = async (kind: 'contact' | 'waitlist' | 'info', createdAt: Date) => {
      const id = generateId();
      await db.insert(submissionsTable).values({ id, kind, email: `${id}@retention.test`, message: 'hello', createdAt: createdAt.toISOString() });
      return id;
    };
    const submissions = {
      oldContact: await submission('contact', outside(retention.submissionDays)),
      recentContact: await submission('contact', inside(retention.submissionDays)),
      oldWaitlist: await submission('waitlist', outside(retention.submissionDays)),
      oldInfo: await submission('info', outside(retention.submissionDays)),
    };
    cases.push({
      rule: 'submissions',
      remaining: async () =>
        (
          await db
            .select({ id: submissionsTable.id })
            .from(submissionsTable)
            .where(inArray(submissionsTable.id, Object.values(submissions)))
        ).map((row) => row.id),
      kept: [submissions.recentContact],
      removed: [submissions.oldContact, submissions.oldWaitlist, submissions.oldInfo],
    });

    interface InvitationAt {
      at?: Date;
      emailedAt?: Date;
      updatedAt?: Date;
    }
    const invitation = async (status: 'draft' | 'pending' | 'declined', { at, emailedAt, updatedAt }: InvitationAt = {}) => {
      const id = generateId();
      await db.insert(invitationsTable).values({
        id,
        email: `${id}@retention.test`,
        channelId: organization.id,
        organizationId: organization.id,
        channelType: 'organization' as const,
        role: memberRole,
        status,
        statusChangedAt: (at ?? ago(1000)).toISOString(),
        declinedAt: status === 'declined' ? (at?.toISOString() ?? null) : null,
        createdBy: user.id,
        createdAt: ago(1000).toISOString(),
        emailedAt: emailedAt?.toISOString() ?? null,
        ...(updatedAt && { updatedAt: updatedAt.toISOString(), updatedBy: user.id }),
      });
      return id;
    };
    const invitations = {
      declinedPastHold: await invitation('declined', { at: outside(retention.declinedInvitationHoldDays) }),
      declinedInHold: await invitation('declined', { at: inside(retention.declinedInvitationHoldDays) }),
      // A manager's resend stamps `updatedAt` and extends the invitation; an invitee's resend extends nothing.
      resentFromLink: await invitation('pending', { at: outside(retention.invitationDays), emailedAt: inside(retention.invitationDays) }),
      resentByManager: await invitation('pending', {
        at: outside(retention.invitationDays),
        emailedAt: inside(retention.invitationDays),
        updatedAt: inside(retention.invitationDays),
      }),
      // Created long ago in a draft and released by a recent publish.
      releasedRecently: await invitation('pending', { at: inside(retention.invitationDays) }),
      neverEmailed: await invitation('pending'),
      draft: await invitation('draft'),
    };
    cases.push({
      rule: 'invitations',
      remaining: async () =>
        (await db.select({ id: invitationsTable.id }).from(invitationsTable).where(eq(invitationsTable.organizationId, organization.id))).map(
          (row) => row.id,
        ),
      kept: [invitations.declinedInHold, invitations.releasedRecently, invitations.resentByManager, invitations.draft],
      removed: [invitations.declinedPastHold, invitations.resentFromLink, invitations.neverEmailed],
    });

    // `newest` holds the latest seq and still goes: a rebuild that regresses the counter moves the generation.
    const plan = await seedAttachmentHome({ id: organization.id }, user.id);
    cleanups.push(() => cleanupEntityHierarchy(db, plan));
    const attachment = async (deletedAt: Date | null, seq: number) => {
      const id = generateId();
      const row = { id, ...plan.channelIdColumns, keys: {}, createdBy: user.id, updatedBy: null, seq };
      await insertAttachmentRow(buildInsertableProduct('attachment', { ...row, deletedAt: deletedAt?.toISOString() ?? null, deletedBy: null }, id));
      return id;
    };
    const tombstones = {
      expired: await attachment(outside(retention.deletedDays), 5),
      recent: await attachment(inside(retention.deletedDays), 6),
      newest: await attachment(outside(retention.deletedDays), 100),
      existing: await attachment(null, 7),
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
      kept: [tombstones.recent, tombstones.existing],
      removed: [tombstones.expired, tombstones.newest],
    });
    cleanups.push(async () => {
      await db.delete(attachmentsTable).where(inArray(attachmentsTable.id, Object.values(tombstones)));
    });

    const limits = { gone: `retention-test:${nanoid(8)}`, kept: `retention-test:${nanoid(8)}` };
    await db.insert(rateLimitsTable).values([
      { key: limits.gone, points: 1, expire: ago(1) },
      { key: limits.kept, points: 1, expire: new Date(Date.now() + day) },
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

    // An LTI-imported account goes unless it signed in, is a member, is inside the period or has an active connection.
    const [liveConnection] = await db
      .insert(connectionsTable)
      .values({
        organizationId: organization.id,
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
        organizationId: organization.id,
        provider: 'https://lms.retention.test',
        subject: nanoid(10),
        email: null,
        connectionId: connectionId ?? null,
        lastSignInAt,
        createdAt: at.toISOString(),
      });
      await db.update(actorsTable).set({ lastSignInAt, createdAt: at.toISOString() }).where(eq(actorsTable.id, account.id));
      if (member) {
        await db.insert(membershipsTable).values({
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
      unheld: await ltiAccount({ at: outside(retention.unusedDays) }),
      recent: await ltiAccount({ at: inside(retention.unusedDays) }),
      launched: await ltiAccount({ at: outside(retention.unusedDays), launched: true }),
      member: await ltiAccount({ at: outside(retention.unusedDays), member: true }),
      connected: await ltiAccount({ at: outside(retention.unusedDays), connectionId: liveConnection.id }),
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

    const member = (userId: string, { id }: { id: string }, createdAt = new Date(), role: MembershipModel['role'] = memberRole) =>
      db.insert(membershipsTable).values({
        organizationId: id,
        channelType: 'organization',
        channelId: id,
        userId,
        role,
        displayOrder: 1,
        createdAt: createdAt.toISOString(),
      });

    // Mock accounts are created in the past: seen today, each account above is in use, and only those below are judged.
    await db.update(actorsTable).set({ lastSeenAt: new Date().toISOString() });
    const account = async (createdAt: Date, { lastSeenAt, lastSignInAt }: { lastSeenAt?: Date; lastSignInAt?: Date } = {}) => {
      const [holder] = await insertUsers({ var: { db } }, { users: [{ ...mockUser(), createdAt: createdAt.toISOString() }] });
      const times = { lastSeenAt: lastSeenAt?.toISOString() ?? null, lastSignInAt: lastSignInAt?.toISOString() ?? null };
      await db.update(actorsTable).set(times).where(eq(actorsTable.id, holder.id));
      return holder.id;
    };
    const unseen = outside(retention.inactiveAccountDays);
    const accounts = {
      unseen: await account(unseen),
      seenLongAgo: await account(ago(retention.inactiveAccountDays * 2), { lastSeenAt: unseen, lastSignInAt: unseen }),
      seenRecently: await account(unseen, { lastSeenAt: inside(retention.inactiveAccountDays) }),
      signedInRecently: await account(unseen, { lastSignInAt: inside(retention.inactiveAccountDays) }),
      young: await account(inside(retention.inactiveAccountDays)),
      member: await account(unseen),
      invited: await account(unseen),
      systemAdmin: await account(unseen),
    };
    await member(accounts.member, organization, unseen);
    const invite = ({ id }: { id: string }, userId: string | null) =>
      db.insert(invitationsTable).values({
        email: `${generateId()}@retention.test`,
        channelId: id,
        organizationId: id,
        channelType: 'organization',
        role: memberRole,
        userId,
        createdBy: user.id,
      });
    await invite(organization, accounts.invited);
    await grantSystemAdmin({ id: accounts.systemAdmin });
    const accountIds = Object.values(accounts);
    cases.push({
      rule: 'inactive accounts',
      remaining: async () => (await db.select({ id: usersTable.id }).from(usersTable).where(inArray(usersTable.id, accountIds))).map((row) => row.id),
      kept: [accounts.seenRecently, accounts.signedInRecently, accounts.young, accounts.member, accounts.invited, accounts.systemAdmin],
      removed: [accounts.unseen, accounts.seenLongAgo],
    });
    // An account whose one way in is a platform goes with its memberships, unless one of them administers something.
    const unseenThroughLti = outside(retention.inactiveLtiAccountDays);
    const ltiOnlyAccount = async (createdAt: Date, { role, email }: { role?: MembershipModel['role']; email?: boolean } = {}) => {
      const id = await account(createdAt);
      if (email) await db.insert(emailsTable).values({ userId: id, email: `${id}@retention.test`, provenAt: createdAt.toISOString() });
      await db
        .insert(identitiesTable)
        .values({ userId: id, kind: 'lti', organizationId: organization.id, provider: 'https://lms.retention.test', subject: id, email: null });
      if (role) await member(id, organization, createdAt, role);
      return id;
    };
    const ltiOnlyAccounts = {
      member: await ltiOnlyAccount(unseenThroughLti, { role: memberRole }),
      left: await ltiOnlyAccount(unseenThroughLti),
      young: await ltiOnlyAccount(inside(retention.inactiveLtiAccountDays), { role: memberRole }),
      administers: await ltiOnlyAccount(unseenThroughLti, { role: hierarchy.getMostPrivilegedRole('organization') }),
      proven: await ltiOnlyAccount(unseenThroughLti, { role: memberRole, email: true }),
    };
    cases.push({
      rule: 'inactive accounts that open the app only through LTI',
      remaining: async () =>
        (
          await db
            .select({ id: usersTable.id })
            .from(usersTable)
            .where(inArray(usersTable.id, Object.values(ltiOnlyAccounts)))
        ).map((row) => row.id),
      kept: [ltiOnlyAccounts.young, ltiOnlyAccounts.administers, ltiOnlyAccounts.proven],
      removed: [ltiOnlyAccounts.member, ltiOnlyAccounts.left],
    });
    // What a removed account wrote keeps its writer.
    cases.push({
      rule: 'actors of inactive accounts',
      remaining: async () =>
        (await db.select({ id: actorsTable.id }).from(actorsTable).where(inArray(actorsTable.id, accountIds))).map((row) => row.id),
      kept: accountIds,
      removed: [],
    });

    const tenantOf = async (createdAt: Date, values: Partial<InsertTenantModel> = {}) => {
      const at = createdAt.toISOString();
      const id = generateId();
      await db.insert(tenantsTable).values({ id, createdAt: at, ...values });
      const [created] = await db
        .insert(organizationsTable)
        .values({ ...mockOrganization({ createdAt: at }), id })
        .returning();
      cleanups.push(async () => {
        await db.delete(organizationsTable).where(eq(organizationsTable.id, id));
        await db.delete(tenantsTable).where(eq(tenantsTable.id, id));
      });
      return created;
    };
    const quiet = outside(retention.quietOrganizationDays);
    const recently = inside(retention.quietOrganizationDays);
    const tenants = {
      quiet: await tenantOf(quiet),
      young: await tenantOf(recently),
      restored: await tenantOf(quiet, { updatedAt: recently.toISOString() }),
      ending: await tenantOf(quiet, { expiresAt: new Date(Date.now() + day).toISOString() }),
      suspended: await tenantOf(quiet, { status: 'suspended' }),
      visited: await tenantOf(quiet),
      joined: await tenantOf(quiet),
      invited: await tenantOf(quiet),
      written: await tenantOf(quiet),
      // No active day is recorded in a test tenant: nobody knows it is unused.
      uncounted: await tenantOf(quiet, { kind: 'test' }),
    };
    // The quiet one holds only old signs of use, and counters a flush wrote today.
    await member(crowded.id, tenants.quiet, quiet);
    await db.insert(activeDaysTable).values([
      { userId: user.id, organizationId: tenants.quiet.id, lastDay: quiet.toISOString().slice(0, 10) },
      { userId: user.id, organizationId: tenants.visited.id, lastDay: recently.toISOString().slice(0, 10) },
    ]);
    await member(user.id, tenants.joined, recently);
    await invite(tenants.invited, null);
    await db.insert(channelCountersTable).values([
      { channelId: tenants.quiet.id, counts: { 'e:c:attachment': 3, 'e:li:h:attachment': quiet.getTime(), 'e:lu:h:attachment': quiet.getTime() } },
      { channelId: tenants.written.id, counts: { 'e:lu:h:attachment': recently.getTime() } },
    ]);
    cleanups.push(async () => {
      await db.delete(channelCountersTable).where(inArray(channelCountersTable.channelId, [tenants.quiet.id, tenants.written.id]));
    });
    const tenantRowIds = Object.values(tenants).map(({ id }) => id);
    cases.push({
      rule: 'quiet tenants',
      remaining: async () =>
        (
          await db
            .select({ id: tenantsTable.id })
            .from(tenantsTable)
            .where(and(inArray(tenantsTable.id, tenantRowIds), ne(tenantsTable.status, 'deleted')))
        ).map((row) => row.id),
      kept: tenantRowIds.filter((id) => id !== tenants.quiet.id),
      removed: [tenants.quiet.id],
    });

    await runRetention();
  });

  afterAll(async () => {
    await db.delete(rateLimitsTable).where(and(like(rateLimitsTable.key, 'retention-test:%')));
    await db.delete(oidcPayloadsTable).where(like(oidcPayloadsTable.id, 'retention-%'));
    await db.delete(submissionsTable).where(like(submissionsTable.email, '%@retention.test'));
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
 * The template declares no owned embedding: this runs the batch statement for one on a test host table.
 * It runs against rows because the statement soft-deletes files.
 */
describe('runRetention() collection of unreferenced owned rows', () => {
  const rule = { entityType: 'attachment', table: 'attachments', hosts: [{ table: 'retention_test_hosts', column: 'files' }], keptHomes: [] };
  const cleanups: (() => Promise<void>)[] = [];

  afterAll(async () => {
    for (const cleanup of cleanups.reverse()) await cleanup();
    await clearDatabase();
  });

  it('soft-deletes a row past its period that no existing host of its organization lists, and keeps every other', async () => {
    const user = await createTestUser('retention-unreferenced@example.com');
    const organization = await createTestOrganization();
    const elsewhere = await createTestOrganization();
    const plan = await seedAttachmentHome({ id: organization.id }, user.id);
    cleanups.push(() => cleanupEntityHierarchy(db, plan));

    const attachment = async (createdAt: Date, deletedAt: string | null = null) => {
      const id = generateId();
      const row = { id, ...plan.channelIdColumns, keys: {}, createdBy: user.id, updatedBy: null };
      const stamps = { createdAt: createdAt.toISOString(), deletedAt, deletedBy: deletedAt ? user.id : null };
      await insertAttachmentRow(buildInsertableProduct('attachment', { ...row, ...stamps }, id));
      return id;
    };
    const old = outside(retention.unusedDays);
    const deletedBefore = ago(3).toISOString();
    const rows = {
      named: await attachment(old),
      young: await attachment(inside(retention.unusedDays)),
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
        (organization_id uuid, deleted_at timestamptz, files uuid[]) ON COMMIT DROP`);
      await tx.execute(sql`INSERT INTO retention_test_hosts (organization_id, deleted_at, files) VALUES
        (${organization.id}, NULL, ARRAY[${rows.named}]::uuid[]),
        (${organization.id}, now(), ARRAY[${rows.namedByDeletedHost}]::uuid[]),
        (${elsewhere.id}, NULL, ARRAY[${rows.namedElsewhere}]::uuid[])`);
      await tx.execute(sql.raw(unreferencedBatchSql(rule)));
    });

    const stored = await db
      .select({ id: attachmentsTable.id, deletedAt: attachmentsTable.deletedAt, deletedBy: attachmentsTable.deletedBy })
      .from(attachmentsTable)
      .where(inArray(attachmentsTable.id, Object.values(rows)));
    // A tombstone a person made keeps its stamps: a run that moved them would put off its removal night after night.
    const earlier = stored.find((row) => row.id === rows.deletedByAPerson);
    expect(earlier).toMatchObject({ deletedBy: user.id });
    expect(Date.parse(earlier?.deletedAt ?? '')).toBe(Date.parse(deletedBefore));
    const collected = stored.filter((row) => row.deletedAt !== null && row.id !== rows.deletedByAPerson);

    expect(collected.map((row) => row.id).sort()).toEqual([rows.unnamed, rows.namedByDeletedHost, rows.namedElsewhere].sort());
  });

  // An app's direct uploads are homed at an upload target and its editor uploads deeper: a wrong condition deletes the first.
  it('keeps an unreferenced row homed at a kept home and collects rows homed deeper', async () => {
    const keptRule = { ...rule, entityType: 'item', table: 'retention_test_files', keptHomes: ['organization'] };
    const [organizationId, courseId, sectionId, projectId] = [generateId(), generateId(), generateId(), generateId()];
    const [listed, inCourse, inProject] = [generateId(), generateId(), generateId()];
    const old = outside(retention.unusedDays).toISOString();

    const collected = await db.transaction(async (tx) => {
      await tx.execute(sql`CREATE TEMP TABLE retention_test_hosts (organization_id uuid, deleted_at timestamptz, files uuid[]) ON COMMIT DROP`);
      await tx.execute(sql`CREATE TEMP TABLE retention_test_files (id uuid, organization_id uuid, course_id uuid, course_section_id uuid,
        project_id uuid, created_at timestamptz, deleted_at timestamptz, deleted_by uuid, updated_at timestamptz, updated_by uuid) ON COMMIT DROP`);
      await tx.execute(sql`INSERT INTO retention_test_files (id, organization_id, course_id, course_section_id, project_id, created_at) VALUES
        (${listed}, ${organizationId}, NULL, NULL, NULL, ${old}),
        (${inCourse}, ${organizationId}, ${courseId}, NULL, NULL, ${old}),
        (${inProject}, ${organizationId}, ${courseId}, ${sectionId}, ${projectId}, ${old})`);
      await tx.execute(sql.raw(unreferencedBatchSql(keptRule, deepHierarchy)));
      const { rows } = await tx.execute<{ id: string }>(sql`SELECT id FROM retention_test_files WHERE deleted_at IS NOT NULL`);
      return rows.map(({ id }) => id);
    });

    expect(collected.sort()).toEqual([inCourse, inProject].sort());
  });
});

/**
 * The template has no channel below the organization: this runs the archive statements of a four-level hierarchy on test
 * tables, because a channel the job archives closes to every member.
 */
describe('runRetention() archive of quiet channels', () => {
  const tables = {
    organization: 'retention_test_organizations',
    course: 'retention_test_courses',
    courseSection: 'retention_test_sections',
    project: 'retention_test_projects',
  };
  const organizationIds: string[] = [];
  const counterKeys: string[] = [];

  afterAll(async () => {
    await db.delete(channelCountersTable).where(inArray(channelCountersTable.channelId, counterKeys));
    await db.delete(tenantsTable).where(inArray(tenantsTable.id, organizationIds));
  });

  it('archives the topmost channel nothing changed in or below, and deletes only a tenant whose organization is as quiet', async () => {
    const old = outside(retention.quietChannelDays);
    const recent = inside(retention.quietChannelDays);
    const earlierEnd = ago(-10).toISOString();

    interface Row {
      id: string;
      organizationId?: string;
      courseId?: string;
      courseSectionId?: string;
      archived?: boolean;
      expiresAt?: string;
      createdAt?: Date;
      updatedAt?: Date;
      updatedBy?: string;
    }
    const rows: Record<keyof typeof tables, Row[]> = { organization: [], course: [], courseSection: [], project: [] };
    const add = (type: keyof typeof tables, row: Omit<Row, 'id'> = {}) => {
      const id = generateId();
      rows[type].push({ id, ...row });
      return id;
    };
    const counters = async (channelId: string, at: Date) => {
      counterKeys.push(channelId);
      await db.insert(channelCountersTable).values({ channelId, counts: { 'e:c:item': 2, 'e:li:h:item': at.getTime() } });
    };
    const longAgo = outside(retention.quietOrganizationDays);
    const organization = async (values: Partial<InsertTenantModel> = {}) => {
      const id = generateId();
      await db.insert(tenantsTable).values({ id, createdAt: longAgo.toISOString(), statusChangedAt: longAgo.toISOString(), ...values });
      organizationIds.push(id);
      rows.organization.push({ id, createdAt: longAgo });
      return { organizationId: id };
    };
    const busy = await organization();

    // Nothing changed anywhere in it: the course alone is archived, and closes what is inside it.
    const dead = { ...(await organization()), createdAt: longAgo };
    const deadCourse = add('course', dead);
    const deadSection = add('courseSection', { ...dead, courseId: deadCourse });
    add('project', { ...dead, courseId: deadCourse, courseSectionId: deadSection });

    // A tenant that is closed, or was until lately, keeps its channels open however quiet.
    add('course', await organization({ status: 'suspended' }));
    add('course', await organization({ statusChangedAt: recent.toISOString(), updatedAt: recent.toISOString() }));

    // A product written two levels down keeps every channel above it open.
    const busyCourse = add('course', busy);
    const busySection = add('courseSection', { ...busy, courseId: busyCourse });
    await counters(add('project', { ...busy, courseId: busyCourse, courseSectionId: busySection }), recent);

    // One section was edited: it and its course stay open, its quiet sibling is archived on its own.
    const partCourse = add('course', busy);
    const quietSection = add('courseSection', { ...busy, courseId: partCourse });
    add('courseSection', { ...busy, courseId: partCourse, updatedAt: recent });

    // The last write of a section the job archived is that archive: no change in its course. A person's archive is one.
    const courseOfArchived = add('course', busy);
    const archivedSection = add('courseSection', { ...busy, courseId: courseOfArchived, archived: true, expiresAt: earlierEnd, updatedAt: recent });
    const archivedByHand = { ...busy, archived: true, expiresAt: earlierEnd, updatedAt: recent, updatedBy: generateId() };
    const handArchivedSection = add('courseSection', { ...archivedByHand, courseId: add('course', busy) });

    // An unarchive is a write of the course, and a project made in a course a change in it.
    add('course', { ...busy, updatedAt: recent });
    add('project', { ...busy, courseId: add('course', busy), createdAt: recent });

    // Old product moments in counters a flush wrote today: no change.
    const courseOfOldProducts = add('course', busy);
    await counters(courseOfOldProducts, old);

    // Inside a course a person archived: the project stays open, and the course keeps its own end.
    const archivedCourse = add('course', { ...busy, archived: true, expiresAt: earlierEnd });
    add('project', { ...busy, courseId: archivedCourse });

    const literal = (value: string | boolean | undefined) =>
      value === undefined ? 'NULL' : typeof value === 'boolean' ? String(value) : `'${value}'`;
    // A temporary table lives on one connection, which the transaction keeps.
    const { archived, quietTenants } = await db.transaction(async (tx) => {
      for (const [type, table] of objectEntries(tables)) {
        await tx.execute(
          sql.raw(`CREATE TEMP TABLE ${table} (id uuid PRIMARY KEY, organization_id uuid, course_id uuid,
            course_section_id uuid, archived boolean NOT NULL, expires_at timestamptz, created_at timestamptz NOT NULL,
            updated_at timestamptz, updated_by uuid) ON COMMIT DROP`),
        );
        for (const row of rows[type]) {
          const values = [row.id, row.organizationId, row.courseId, row.courseSectionId, row.archived ?? false, row.expiresAt];
          const stamps = [(row.createdAt ?? old).toISOString(), row.updatedAt?.toISOString(), row.updatedBy];
          await tx.execute(sql.raw(`INSERT INTO ${table} VALUES (${[...values, ...stamps].map(literal).join(', ')})`));
        }
      }
      for (const type of ['course', 'courseSection', 'project']) await tx.execute(sql.raw(quietChannelBatchSql(type, tables, deepHierarchy)));

      const channelTables = [tables.course, tables.courseSection, tables.project];
      const archived = await tx.execute<{ id: string; expires_at: string | Date; updated_by: string | null }>(
        sql.raw(channelTables.map((table) => `SELECT id, expires_at, updated_by FROM ${table} WHERE archived`).join(' UNION ALL ')),
      );
      const quietTenants = await tx.execute<{ id: string }>(sql.raw(quietTenantsSql(tables, deepHierarchy)));
      return { archived: archived.rows, quietTenants: quietTenants.rows.map((row) => row.id) };
    });

    const archivedBefore = [archivedSection, handArchivedSection, archivedCourse];
    const byJob = archived.filter((row) => !archivedBefore.includes(row.id));
    expect(byJob.map((row) => row.id).sort()).toEqual([deadCourse, quietSection, courseOfArchived, courseOfOldProducts].sort());

    const end = Date.now() + retention.archivedChannelDays * day;
    for (const row of byJob) {
      expect(row.updated_by).toBeNull();
      expect(Math.abs(new Date(row.expires_at).getTime() - end)).toBeLessThan(day);
    }
    // An earlier archive keeps its end.
    for (const row of archived.filter((row) => archivedBefore.includes(row.id)))
      expect(new Date(row.expires_at).getTime()).toBe(Date.parse(earlierEnd));

    // The job's own archive of the dead course is no change in its organization.
    expect(quietTenants).toEqual([dead.organizationId]);
  });
});
