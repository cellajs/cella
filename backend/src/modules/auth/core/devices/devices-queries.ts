// review:unreviewed

import { and, eq, gt, inArray, isNotNull, notInArray, type SQL, sql } from 'drizzle-orm';
import type { DbContext } from '#/core/context';
import { devicesTable } from '#/modules/auth/core/devices/devices-db';
import { sessionsTable } from '#/modules/auth/core/sessions/sessions-db';
import { activeSessionWhere } from '#/modules/auth/core/sessions/sessions-queries';
import type { PushSubscription } from '#/modules/push/push-schema';
import { emailsTable } from '#/modules/user/emails-db';
import { getIsoDate } from '#/utils/iso-date';

/** Records a browser's sign-in; of parallel sign-ins exactly one sees `isNew`, since only an insert has `xmax = 0`. */
export const upsertDevice = async (ctx: DbContext, { userId, deviceIdHash }: { userId: string; deviceIdHash: string }) => {
  const now = getIsoDate();
  const [row] = await ctx.var.db
    .insert(devicesTable)
    .values({ userId, deviceIdHash, createdAt: now, lastSignInAt: now })
    .onConflictDoUpdate({ target: [devicesTable.userId, devicesTable.deviceIdHash], set: { lastSignInAt: now } })
    .returning({ isNew: sql<boolean>`(xmax = 0)` });
  return row;
};

interface FindDevicesByEmailOpts {
  /** The normalized address. */
  email: string;
}

/** The device rows of the account that holds `email`; empty when no account does. */
export const findDevicesByEmail = async (ctx: DbContext, { email }: FindDevicesByEmailOpts) =>
  ctx.var.db
    .select({ userId: devicesTable.userId, deviceIdHash: devicesTable.deviceIdHash })
    .from(emailsTable)
    .innerJoin(devicesTable, eq(devicesTable.userId, emailsTable.userId))
    .where(eq(emailsTable.email, email));

interface FindNewDevicesOpts {
  userId: string;
  /** Devices first signed in from after this ISO timestamp. */
  createdAfter: string;
}

/** The user's devices first used after `createdAfter`, except the oldest: an account's first browser is never new. */
export const findNewDevices = async (ctx: DbContext, { userId, createdAfter }: FindNewDevicesOpts) => {
  const oldestCreatedAt = sql`(select min(${devicesTable.createdAt}) from ${devicesTable} where ${devicesTable.userId} = ${userId})`;
  return ctx.var.db
    .select({ deviceIdHash: devicesTable.deviceIdHash })
    .from(devicesTable)
    .where(and(eq(devicesTable.userId, userId), gt(devicesTable.createdAt, createdAfter), gt(devicesTable.createdAt, oldestCreatedAt)));
};

interface CountEmailedDevicesOpts {
  userId: string;
  /** Count emails sent after this ISO timestamp. */
  since: string;
}

/** How many new sign-in emails went out to the user since `since`. */
export const countEmailedDevices = async (ctx: DbContext, { userId, since }: CountEmailedDevicesOpts) =>
  ctx.var.db.$count(devicesTable, and(eq(devicesTable.userId, userId), gt(devicesTable.emailedAt, since)));

/** Stamps the moment a new sign-in email went out for this device row. */
export const stampDeviceEmailed = async (ctx: DbContext, { userId, deviceIdHash }: { userId: string; deviceIdHash: string }) => {
  await ctx.var.db
    .update(devicesTable)
    .set({ emailedAt: getIsoDate() })
    .where(and(eq(devicesTable.userId, userId), eq(devicesTable.deviceIdHash, deviceIdHash)));
};

/** The device ids of the user's sessions that meet the condition; an embedded session has none. */
const deviceIdsOfSessions = (ctx: DbContext, userId: string, sessionWhere: SQL | undefined) =>
  ctx.var.db
    .select({ deviceIdHash: sessionsTable.deviceIdHash })
    .from(sessionsTable)
    .where(and(eq(sessionsTable.userId, userId), isNotNull(sessionsTable.deviceIdHash), sessionWhere));

interface SessionOfUser {
  userId: string;
  sessionId: string;
}

/** Matches nothing once the session ended: the auth cache may still let its requests through. */
const deviceOfSessionWhere = (ctx: DbContext, { userId, sessionId }: SessionOfUser) =>
  and(
    eq(devicesTable.userId, userId),
    inArray(devicesTable.deviceIdHash, deviceIdsOfSessions(ctx, userId, and(eq(sessionsTable.id, sessionId), activeSessionWhere(getIsoDate())))),
  );

interface UpdatePushSubscriptionOpts extends SessionOfUser {
  /** Null stops the pushes to the session's browser. */
  subscription: PushSubscription | null;
}

/** Stores where pushes to the session's browser go; false when the session has no device to store it on. */
export const updatePushSubscription = async (ctx: DbContext, { subscription, ...session }: UpdatePushSubscriptionOpts): Promise<boolean> => {
  const rows = await ctx.var.db
    .update(devicesTable)
    .set({ pushSubscription: subscription })
    .where(deviceOfSessionWhere(ctx, session))
    .returning({ userId: devicesTable.userId });
  return rows.length > 0;
};

/** Whether pushes go to the session's browser. */
export const hasPushSubscription = async (ctx: DbContext, session: SessionOfUser): Promise<boolean> =>
  (await ctx.var.db.$count(devicesTable, and(deviceOfSessionWhere(ctx, session), isNotNull(devicesTable.pushSubscription)))) > 0;

/** Every push subscription of these users, one per browser. */
export const findPushSubscriptions = async (ctx: DbContext, { userIds }: { userIds: string[] }): Promise<PushSubscription[]> => {
  const rows = await ctx.var.db
    .select({ subscription: devicesTable.pushSubscription })
    .from(devicesTable)
    .where(and(inArray(devicesTable.userId, userIds), isNotNull(devicesTable.pushSubscription)));
  return rows.flatMap(({ subscription }) => subscription ?? []);
};

interface ClearGonePushSubscriptionsOpts {
  userIds: string[];
  /** Endpoints a push service reported gone (404/410). */
  endpoints: string[];
}

/** Compares the endpoint: a browser may have registered a new one since the push went out. */
export const clearGonePushSubscriptions = async (ctx: DbContext, { userIds, endpoints }: ClearGonePushSubscriptionsOpts): Promise<void> => {
  await ctx.var.db
    .update(devicesTable)
    .set({ pushSubscription: null })
    .where(and(inArray(devicesTable.userId, userIds), inArray(sql`${devicesTable.pushSubscription}->>'endpoint'`, endpoints)));
};

interface ClearSignedOutPushOpts {
  userId: string;
  /** Only the browsers of these sessions; undefined for every browser of the user. */
  sessionIds: string[] | undefined;
}

/** Stops the pushes to the user's browsers without an active session, an expired one's too; call it once the sessions ended. */
export const clearSignedOutPushSubscriptions = async (ctx: DbContext, { userId, sessionIds }: ClearSignedOutPushOpts): Promise<void> => {
  await ctx.var.db
    .update(devicesTable)
    .set({ pushSubscription: null })
    .where(
      and(
        eq(devicesTable.userId, userId),
        isNotNull(devicesTable.pushSubscription),
        notInArray(devicesTable.deviceIdHash, deviceIdsOfSessions(ctx, userId, activeSessionWhere(getIsoDate()))),
        sessionIds && inArray(devicesTable.deviceIdHash, deviceIdsOfSessions(ctx, userId, inArray(sessionsTable.id, sessionIds))),
      ),
    );
};
