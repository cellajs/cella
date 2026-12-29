// review:unreviewed

import { type ActivityAction, appConfig, checkAccessPerActor, type ProductEntityType, rowToCheck } from 'shared';
import { deriveDescription } from 'shared/documents/derive-description-core';
import { buildNotificationLink } from 'shared/notification-link';
import { productLocationOf } from 'shared/product-location';
import { baseDb } from '#/db/db';
import { tenantReadById } from '#/db/tenant-transaction';
import type { ActivityRow, ProductActivityEvent } from '#/lib/activity-bus';
import { toUser } from '#/modules/entities/stream/audiences';
import { sendSignal } from '#/modules/entities/stream/send-signal';
import type { NotificationKind } from '#/modules/notification/notification-kinds';
import {
  getUserAccess,
  insertNotificationsIgnoringDuplicates,
  type NotificationInsert,
  type WrittenNotification,
} from '#/modules/notification/notification-queries';
import {
  findSubjectRows,
  getNotificationSource,
  type NotificationCandidate,
  type NotificationSource,
  type NotificationSubjectRow,
} from '#/modules/notification/notification-sources';
import { sendInstantEmails } from '#/modules/notification/operations/send-instant-emails';
import { isPushSendConfigured, sendNotificationPush } from '#/modules/push/push-sender';
import { loadTenant } from '#/modules/tenants/load-tenant';
import { statusRejection } from '#/modules/tenants/tenant-serving';
import { log } from '#/utils/logger';

/** Runs off the activity bus, outside any request. */
const dbCtx = { var: { db: baseDb } };

/**
 * Turns one activity event into inbox rows; a mention never reaches a user who may not read the row.
 * A tenant that serves no one notifies no one: its members can no longer open what an email or push would quote.
 * A signal and a push go only to recipients of a new inbox row, after it commits; the instant email waits for every row.
 */
export async function fanOutNotifications(event: ProductActivityEvent): Promise<void> {
  const source = getNotificationSource(event.entityType);
  if (!source) return;
  const { organizationId } = event;

  // A row notifies only through mentions or the source's recipient rule: a row with neither is not re-read.
  const changes = event.rows.flatMap((row) => {
    const readsMentions = mayAddMentions(event.action, row);
    return readsMentions || source.declaration.resolveRecipients ? [{ row, subjectId: row.rowData.id, readsMentions }] : [];
  });
  if (changes.length === 0 || statusRejection(await loadTenant(organizationId))) return;

  // An event carries only the rows' permission columns: the rows are re-read with their body.
  const subjectIds = [...new Set(changes.map(({ subjectId }) => subjectId))];
  const subjects = new Map(
    (await tenantReadById(organizationId, (tx) => findSubjectRows(source, tx, subjectIds, { body: true }))).map((subject) => [subject.id, subject]),
  );

  const told: WrittenNotification[] = [];
  // In commit order: a later write of a subject sees who an earlier write told.
  for (const { row, subjectId, readsMentions } of changes) {
    const subject = subjects.get(subjectId);
    if (!subject) continue;
    const mentionsAreNew = event.action !== 'create' || source.declaration.readsMentionsOnCreate?.(subject) !== false;
    try {
      told.push(...(await fanOutRow(organizationId, row, source, subject, readsMentions && mentionsAreNew)));
    } catch (error) {
      log.error('Notification fan-out failed for row', { error, activityId: row.activityId, subjectId });
    }
  }
  await sendInstantEmails(told, subjects);
}

/** Replication emits a published draft as a create: a mention written in the draft notifies at publish. */
function mayAddMentions(action: ActivityAction, { changedFields }: ActivityRow): boolean {
  if (action === 'create') return true;
  if (action !== 'update') return false;
  return !changedFields || changedFields.includes('description');
}

/** Writes one row's notifications, then signals and pushes the recipients written; returns their rows. */
async function fanOutRow(
  organizationId: string,
  { activityId, actorId }: ActivityRow,
  source: NotificationSource,
  row: NotificationSubjectRow,
  readsMentions: boolean,
): Promise<WrittenNotification[]> {
  const { entityType } = source;

  const candidates = new Map<string, NotificationCandidate>();
  // The first kind added wins: a mention outranks the kind `resolveRecipients` gives the same user.
  const add = (userId: string | null | undefined, kind: NotificationKind) => {
    if (!userId || userId === actorId) return;
    candidates.getOrInsert(userId, { userId, kind });
  };

  if (readsMentions) for (const mentioned of deriveDescription(row.description).mentions) add(mentioned, 'mention');

  const { resolveRecipients, resolveThreadId } = source.declaration;
  if (resolveRecipients) {
    const recipients = await tenantReadById(organizationId, (tx) => resolveRecipients(tx, row));
    for (const recipient of recipients) add(recipient.userId, recipient.kind);
  }

  if (candidates.size === 0) return [];

  const place = { ...productLocationOf(entityType, row), threadId: resolveThreadId?.(row) ?? row.id };
  const allowed = await filterByReadAccess(entityType, row, place.channelId, [...candidates.values()]);
  if (allowed.length === 0) return [];

  const told = await insertNotificationsIgnoringDuplicates(dbCtx, {
    rows: allowed.map<NotificationInsert>((recipient) => ({ ...recipient, ...place, activityId, actorId })),
  });

  if (told.length === 0) return [];
  log.debug('Notifications created', { activityId, subjectId: row.id, recipientCount: told.length });

  // An open stream hears of its inbox row at once; the push below goes only to users with no open stream (`hasOpenStream`).
  await Promise.all(told.map(({ userId }) => sendSignal('notification.created', toUser(userId), { organizationId, subjectId: row.id })));

  if (isPushSendConfigured()) {
    const primaryKind = told.some((recipient) => recipient.kind === 'mention') ? 'mention' : told[0].kind;
    const url = buildNotificationLink(appConfig.frontendUrl, place);
    await sendNotificationPush(
      told.map((recipient) => recipient.userId),
      { t: 'notif', activityId, channelId: place.channelId, kind: primaryKind, url },
    );
  }
  return told;
}

/** Keeps members of the row's organization who may read the row; muting drops all but mentions. */
async function filterByReadAccess(
  entityType: ProductEntityType,
  row: NotificationSubjectRow,
  channelId: string,
  candidates: NotificationCandidate[],
): Promise<NotificationCandidate[]> {
  const accessByUser = await getUserAccess(dbCtx, { userIds: candidates.map((candidate) => candidate.userId) });
  const known = candidates.flatMap((candidate) => {
    const access = accessByUser.get(candidate.userId);
    const belongs = access?.bindings.some((membership) => membership.organizationId === row.organizationId);
    return access && belongs ? [{ candidate, access }] : [];
  });

  const accesses = known.map(({ access }) => access);
  const decisions = checkAccessPerActor(accesses, 'read', rowToCheck(entityType, row));

  return known.flatMap(({ candidate, access }, index) => {
    if (!decisions[index]) return [];
    // A mention is addressed to the user, so a muted membership never silences it.
    if (candidate.kind === 'mention') return [candidate];

    const muted = access.bindings.some((membership) => membership.channelId === channelId && membership.muted);
    return muted ? [] : [candidate];
  });
}
