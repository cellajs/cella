import { and, asc, count, desc, eq, getColumns, inArray, isNull, lt, or, type SQL, sql } from 'drizzle-orm';
import { type Access, appConfig } from 'shared';
import { generateId } from 'shared/utils/entity-id';
import type { DbContext } from '#/core/context';
import { exactTotal, resolveListTotal } from '#/db/utils/list-total';
import { updateStamps } from '#/db/utils/stamps';
import { type MembershipBaseModel, toMembershipBase } from '#/modules/memberships/helpers/select';
import { membershipsTable } from '#/modules/memberships/memberships-db';
import { findMembershipsByUserIds } from '#/modules/memberships/memberships-queries';
import {
  type DigestFrequency,
  defaultPreferences,
  type InsertNotificationModel,
  type NotificationPreferencesModel,
  notificationPreferencesTable,
  notificationsTable,
} from '#/modules/notification/notification-db';
import { notificationRowSchema } from '#/modules/notification/notification-schema';
import { findSystemRoleHolders } from '#/modules/system/system-queries';
import { systemRolesTable } from '#/modules/system/system-roles-db';
import { servingTenantWhere } from '#/modules/tenants/tenant-serving';
import { emailsTable } from '#/modules/user/emails-db';
import { usersTable } from '#/modules/user/user-db';
import { findExistingUserIds } from '#/modules/user/user-queries';
import { type ChannelMinimalBase, minimalBaseColumns, toMinimalBase, type UserMinimalBase } from '#/schemas/minimal-base';
import { getEntityTable } from '#/tables';
import { getIsoDate } from '#/utils/iso-date';
import { pick } from '#/utils/pick';

/**
 * The recipient still belongs to the notification's organization, or is a system admin. A member who left keeps no
 * inbox row, digest line or mail from it; what a member may read inside it is checked per row by the callers.
 */
const recipientStillBelongs = sql`(
  exists (
    select 1 from ${membershipsTable}
    where ${membershipsTable.userId} = ${notificationsTable.userId}
      and ${membershipsTable.organizationId} = ${notificationsTable.organizationId}
  )
  or exists (
    select 1 from ${systemRolesTable}
    where ${systemRolesTable.userId} = ${notificationsTable.userId} and ${systemRolesTable.role} = 'admin'
  )
)`;

/** Whose inbox a request reads, and the tenants whose rows it shows. */
export interface InboxReader {
  userId: string;
  /** The tenants the session may act in now (`ctx.var.memberships`). */
  tenantIds: string[];
  /** A system admin also sees the rows of any other tenant that serves. */
  isSystemAdmin: boolean;
}

/** The rows of the reader's inbox a request lists: of an organization they still belong to, in a tenant they may act in now. */
const inboxRows = ({ userId, tenantIds, isSystemAdmin }: InboxReader) =>
  and(
    eq(notificationsTable.userId, userId),
    recipientStillBelongs,
    isSystemAdmin ? servingTenantWhere(notificationsTable.tenantId) : inArray(notificationsTable.tenantId, tenantIds),
  );

export interface FindNotificationsOpts extends InboxReader {
  unreadOnly: boolean;
  offset: number;
  limit: number;
}

const notificationRowColumns = pick(getColumns(notificationsTable), notificationRowSchema.keyof().options);

/** A window of a user's inbox, newest first, and the rows the inbox holds. */
export async function findNotificationsByUser(ctx: DbContext, { unreadOnly, offset, limit, ...reader }: FindNotificationsOpts) {
  const { db } = ctx.var;
  const where = and(inboxRows(reader), unreadOnly ? isNull(notificationsTable.readAt) : undefined);

  const itemsQuery = db
    .select(notificationRowColumns)
    .from(notificationsTable)
    .where(where)
    .orderBy(desc(notificationsTable.createdAt), desc(notificationsTable.id))
    .limit(limit)
    .offset(offset);

  return resolveListTotal(itemsQuery, exactTotal(db.select({ total: count() }).from(notificationsTable).where(where)));
}

/** Counts the user's unread rows the inbox lists. */
export async function countUnreadByUser(ctx: DbContext, reader: InboxReader): Promise<number> {
  const [row] = await ctx.var.db
    .select({ count: sql<number>`count(*)::int` })
    .from(notificationsTable)
    .where(and(inboxRows(reader), isNull(notificationsTable.readAt)));

  return row?.count ?? 0;
}

interface MarkNotificationsReadOpts {
  userId: string;
  /** The rows to mark; every unread row of the user when omitted or empty. */
  ids?: string[];
  /** Marks everything sharing one context, whatever `ids` holds. */
  contextId?: string;
}

/** Marks the user's unread rows of one context, the given rows, or all of them read. Idempotent. */
export async function markNotificationsRead(ctx: DbContext, { userId, ids, contextId }: MarkNotificationsReadOpts): Promise<number> {
  const filters = [eq(notificationsTable.userId, userId), isNull(notificationsTable.readAt)];
  if (contextId) filters.push(eq(notificationsTable.contextId, contextId));
  else if (ids?.length) filters.push(inArray(notificationsTable.id, ids));

  const updated = await ctx.var.db
    .update(notificationsTable)
    .set({ readAt: getIsoDate() })
    .where(and(...filters))
    .returning({ id: notificationsTable.id });

  return updated.length;
}

/** The user's preferences row; undefined for a user who never saved one, whose preferences are `defaultPreferences`. */
export async function findPreferences(ctx: DbContext, { userId }: { userId: string }) {
  const [row] = await ctx.var.db.select().from(notificationPreferencesTable).where(eq(notificationPreferencesTable.userId, userId)).limit(1);
  return row;
}

interface UpdatePreferencesOpts {
  userId: string;
  values: Partial<Pick<NotificationPreferencesModel, 'mentionEmails' | 'commentEmails' | 'digest'>>;
}

/** Writes the given preferences as their user; a user without a row gets one with the defaults for the rest. */
export async function updatePreferences(ctx: DbContext, { userId, values }: UpdatePreferencesOpts) {
  const stamps = updateStamps(userId);
  const [updated] = await ctx.var.db
    .insert(notificationPreferencesTable)
    .values({ userId, ...values, createdBy: userId, ...stamps })
    .onConflictDoUpdate({ target: notificationPreferencesTable.userId, set: { ...values, ...stamps } })
    .returning();

  return updated;
}

/** The columns the fan-out writes, the same list its insert SQL names; the rest take their defaults. */
export type NotificationInsert = Required<
  Pick<
    InsertNotificationModel,
    | 'userId'
    | 'kind'
    | 'productType'
    | 'subjectId'
    | 'contextId'
    | 'channelId'
    | 'channelType'
    | 'organizationId'
    | 'tenantId'
    | 'activityId'
    | 'actorId'
  >
>;

/** A row the fan-out wrote, with its id. */
export type WrittenNotification = NotificationInsert & { id: string };

/**
 * Inserts notifications, skipping any recipient who already holds one for the subject: a CDC redelivery, an edit and
 * a republish tell nobody twice. The table is partitioned, so it cannot carry the unique constraint `ON CONFLICT`
 * would need as an arbiter; a transaction-scoped lock on each subject makes two overlapping deliveries of one change
 * wait for each other, so the second one sees the first one's rows.
 * @returns The rows written, none for a recipient told before.
 */
export async function insertNotificationsIgnoringDuplicates(
  ctx: DbContext,
  { rows }: { rows: NotificationInsert[] },
): Promise<WrittenNotification[]> {
  if (rows.length === 0) return [];

  const candidates = rows.map((row) => ({ ...row, id: generateId() }));
  const values = sql.join(
    candidates.map(
      (row) =>
        sql`(${row.id}::uuid, now(), ${row.userId}::uuid, ${row.actorId}::uuid, ${row.kind}, ${row.productType}, ${row.subjectId}::uuid, ${row.contextId}::uuid, ${row.channelId}::uuid, ${row.channelType}, ${row.organizationId}::uuid, ${row.tenantId}, ${row.activityId})`,
    ),
    sql`, `,
  );

  return ctx.var.db.transaction(async (tx) => {
    // Sorted, so inserts that share subjects lock in one order; each lock is its own statement, so the insert's snapshot follows it.
    for (const subjectId of [...new Set(rows.map((row) => row.subjectId))].toSorted()) {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`notifications:${subjectId}`}, 0))`);
    }

    const result = await tx.execute<{ id: string }>(sql`
    WITH candidate (id, created_at, user_id, actor_id, kind, product_type, subject_id, context_id, channel_id, channel_type, organization_id, tenant_id, activity_id) AS (
      VALUES ${values}
    )
    INSERT INTO notifications (id, created_at, user_id, actor_id, kind, product_type, subject_id, context_id, channel_id, channel_type, organization_id, tenant_id, activity_id)
    SELECT c.id, c.created_at, c.user_id, c.actor_id, c.kind, c.product_type, c.subject_id, c.context_id, c.channel_id, c.channel_type, c.organization_id, c.tenant_id, c.activity_id
    FROM candidate c
    WHERE NOT EXISTS (
      SELECT 1 FROM notifications n
      WHERE n.user_id = c.user_id AND n.subject_id = c.subject_id
    )
    RETURNING id
  `);

    const written = new Set(result.rows.map((row) => row.id));
    return candidates.filter((row) => written.has(row.id));
  });
}

/** Always the identified variant: these are known users, never the anonymous actor. */
type UserAccess = Extract<Access<MembershipBaseModel>, { actorId: string }>;

/**
 * Build permission `Access` objects for arbitrary users, connected or not. An id that names no user gets none: a
 * mention is written by a client, and an author can be a service account, which has no inbox.
 *
 * Memberships and system-admin status are loaded and paired here on purpose: `accessFrom` warns that hand-assembling
 * an Access risks pairing one user's memberships with another's identity, and that warning applies with more force to a
 * loop over many users.
 */
export async function getUserAccess(ctx: DbContext, { userIds }: { userIds: string[] }): Promise<Map<string, UserAccess>> {
  const result = new Map<string, UserAccess>();
  if (userIds.length === 0) return result;

  const unique = [...new Set(userIds)];

  const [users, memberships, systemAdmins] = await Promise.all([
    findExistingUserIds(ctx, { ids: unique }),
    findMembershipsByUserIds(ctx, { userIds: unique }),
    findSystemRoleHolders(ctx, { userIds: unique, role: 'admin' }),
  ]);

  const adminIds = new Set(systemAdmins.map((row) => row.userId));
  const bases = memberships.map((row) => toMembershipBase(row));
  const byUser = Map.groupBy(bases, (membership) => membership.userId);

  for (const { id: userId } of users) {
    result.set(userId, {
      // An offline user is read as a session would be: unmasked.
      scopes: null,
      actorId: userId,
      isSystemAdmin: adminIds.has(userId),
      memberships: byUser.get(userId) ?? [],
    });
  }

  return result;
}

/**
 * Minimal references for a set of channel ids, organizations included, keyed by id. The caller need not know which
 * table each id lives in: a digest groups by channel and a card shows its place.
 *
 * Channel tables sit outside RLS (application-layer guards cover them), and the ids only ever come from rows the
 * recipient was already cleared to read, or from the organization of an inbox row, which the recipient belongs to.
 */
export async function findChannelsMinimal(ctx: DbContext, { channelIds }: { channelIds: string[] }) {
  const channels = new Map<string, ChannelMinimalBase>();
  if (channelIds.length === 0) return channels;

  const unique = [...new Set(channelIds)];

  await Promise.all(
    appConfig.channelEntityTypes.map(async (channelType) => {
      const table = getEntityTable(channelType);
      const rows = await ctx.var.db.select(minimalBaseColumns(table)).from(table).where(inArray(table.id, unique));
      for (const row of rows) channels.set(row.id, toMinimalBase(channelType, row));
    }),
  );

  return channels;
}

interface UserIdsOpts {
  userIds: string[];
}

/**
 * Recipients with a verified address, each with the instant mail categories they keep on; anyone else keeps the in-app
 * notification only. A user without a preferences row keeps the defaults.
 */
export async function findVerifiedRecipients(ctx: DbContext, { userIds }: UserIdsOpts) {
  if (userIds.length === 0) return [];

  return ctx.var.db
    .selectDistinctOn([usersTable.id], {
      id: usersTable.id,
      email: usersTable.email,
      name: usersTable.name,
      languageCode: usersTable.languageCode,
      mentionEmails: sql<boolean>`coalesce(${notificationPreferencesTable.mentionEmails}, ${defaultPreferences.mentionEmails})`,
      commentEmails: sql<boolean>`coalesce(${notificationPreferencesTable.commentEmails}, ${defaultPreferences.commentEmails})`,
    })
    .from(usersTable)
    .innerJoin(emailsTable, eq(emailsTable.userId, usersTable.id))
    .leftJoin(notificationPreferencesTable, eq(notificationPreferencesTable.userId, usersTable.id))
    .where(inArray(usersTable.id, userIds))
    .orderBy(usersTable.id);
}

/** Minimal user objects for actors with their given name, keyed by id; an actor that is no user, or a deleted one, is absent. */
export async function findUsersMinimal(ctx: DbContext, { userIds }: UserIdsOpts) {
  if (userIds.length === 0) return new Map<string, UserMinimalBase & { givenName: string | null }>();

  const rows = await ctx.var.db
    .select(pick(usersTable, ['id', 'name', 'slug', 'thumbnailUrl', 'givenName']))
    .from(usersTable)
    .where(inArray(usersTable.id, [...new Set(userIds)]));

  return new Map(rows.map((row) => [row.id, { ...toMinimalBase('user', row), givenName: row.givenName }]));
}

/** Stamps the rows whose instant mail went out, so the digest does not repeat them. */
export async function stampNotificationsMailed(ctx: DbContext, { ids }: { ids: string[] }): Promise<void> {
  if (ids.length === 0) return;
  await ctx.var.db.update(notificationsTable).set({ mailedAt: getIsoDate() }).where(inArray(notificationsTable.id, ids));
}

/**
 * Rows a digest may still carry: unread, never mailed, of an organization the recipient still belongs to in a tenant
 * that serves, created in `[since, before)`. A tenant's sign-in policy does not count here: a job reads no session.
 * `before` is the run's start and `createdAt` the start of the insert's transaction. A row whose insert began during a
 * run falls in the recipient's next window, and one that began before the run and committed after this read falls in
 * neither.
 */
const undigestedRows = (since: SQL | string, before: string) => sql`${notificationsTable.readAt} is null
  and ${notificationsTable.mailedAt} is null
  and ${notificationsTable.createdAt} >= ${since}
  and ${notificationsTable.createdAt} < ${before}
  and ${recipientStillBelongs}
  and ${servingTenantWhere(notificationsTable.tenantId)}`;

interface FindDueDigestRecipientsOpts {
  /** The run's start: every window ends there. */
  runAt: string;
  /** Start of the run's day: a recipient already run since then is not due. */
  dayStart: string;
  includeWeekly: boolean;
  limit: number;
}

/**
 * Recipients whose digest is due, each with where their window starts: verified address, cadence on (the default without
 * a preferences row), not yet run today, and at least one row `findUndigestedNotifications` returns for the window. It
 * starts at `lastDigestAt`, so a late or skipped run resumes where the previous one stopped, but reaches back no further
 * than the cadence plus a day: a first digest, and the first after the digest was off, cover recent rows only.
 * @returns `windowStart` as the driver's text, for `findUndigestedNotifications` to take as it is: no JavaScript `Date` reads it.
 */
export async function findDueDigestRecipients(ctx: DbContext, { runAt, dayStart, includeWeekly, limit }: FindDueDigestRecipientsOpts) {
  const digest = sql<DigestFrequency>`coalesce(${notificationPreferencesTable.digest}, ${defaultPreferences.digest})`;
  const cadences: DigestFrequency[] = includeWeekly ? ['daily', 'weekly'] : ['daily'];
  const reach = sql`case when ${digest} = 'weekly' then interval '8 days' else interval '2 days' end`;
  // greatest() skips nulls: without a stamp the window starts at the furthest reach.
  const windowStart = sql<string>`greatest(${notificationPreferencesTable.lastDigestAt}, ${runAt}::timestamptz - ${reach})`;
  const hasUndigested = sql`exists (
    select 1 from ${notificationsTable}
    where ${notificationsTable.userId} = ${usersTable.id} and ${undigestedRows(windowStart, runAt)}
  )`;

  return (
    ctx.var.db
      .selectDistinctOn([usersTable.id], {
        userId: usersTable.id,
        digest,
        windowStart,
        email: usersTable.email,
        name: usersTable.name,
        languageCode: usersTable.languageCode,
      })
      .from(usersTable)
      // Verified addresses only.
      .innerJoin(emailsTable, eq(emailsTable.userId, usersTable.id))
      .leftJoin(notificationPreferencesTable, eq(notificationPreferencesTable.userId, usersTable.id))
      .where(
        and(
          inArray(digest, cadences),
          or(isNull(notificationPreferencesTable.lastDigestAt), lt(notificationPreferencesTable.lastDigestAt, dayStart)),
          hasUndigested,
        ),
      )
      .orderBy(usersTable.id)
      .limit(limit)
  );
}

/** One recipient's digest window `[since, before)`. */
export interface FindUndigestedNotificationsOpts {
  userId: string;
  /** The window's start, as `findDueDigestRecipients` gave it. */
  since: string;
  /** The run's start, where the window ends. */
  before: string;
  limit: number;
}

/** The rows of a user's digest window, oldest first. */
export async function findUndigestedNotifications(ctx: DbContext, { userId, since, before, limit }: FindUndigestedNotificationsOpts) {
  return ctx.var.db
    .select(pick(notificationsTable, ['kind', 'productType', 'subjectId', 'channelId', 'contextId', 'tenantId']))
    .from(notificationsTable)
    .where(and(eq(notificationsTable.userId, userId), undigestedRows(since, before)))
    .orderBy(asc(notificationsTable.createdAt))
    .limit(limit);
}

interface StampDigestRunOpts {
  userId: string;
  /** The run's start, where the user's next window starts. */
  ranAt: string;
}

/** Settles a recipient's window once their digest went out or had nothing to say. Upserts, so a user without a row gets one with the defaults. */
export async function stampDigestRun(ctx: DbContext, { userId, ranAt }: StampDigestRunOpts): Promise<void> {
  await ctx.var.db
    .insert(notificationPreferencesTable)
    .values({ userId, lastDigestAt: ranAt })
    .onConflictDoUpdate({ target: notificationPreferencesTable.userId, set: { lastDigestAt: ranAt } });
}
