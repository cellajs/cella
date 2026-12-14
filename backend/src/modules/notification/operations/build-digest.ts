// review:unreviewed

import type { DbContext } from '#/core/context';
import { type DigestSection, describeDigestRow } from '#/modules/notification/helpers/render-digest-html';
import {
  type FindUndigestedNotificationsOpts,
  findChannelsMinimal,
  findUndigestedNotifications,
  getUserAccess,
} from '#/modules/notification/notification-queries';
import { findContextNames } from '#/modules/notification/notification-sources';
import { findReadableSubjectIds } from '#/modules/notification/operations/readable-subjects';

/** Rows quoted per channel before the section collapses into "and N more". */
const rowsPerChannel = 5;

/** Rows read per digest, oldest first; rows past the limit appear in no line and no overflow count. */
const maxRows = 500;

interface BuildDigestOpts extends Omit<FindUndigestedNotificationsOpts, 'limit'> {
  /** Recipient language of the lines. */
  lng: string;
}

/**
 * One user's digest sections for `[since, before)`, naming only what the recipient can open now.
 * Rows emailed instantly are left out, unless their `emailedAt` stamp failed after the email went out.
 */
export async function buildDigestForUser(ctx: DbContext, { userId, since, before, lng }: BuildDigestOpts): Promise<DigestSection[]> {
  const undigested = await findUndigestedNotifications(ctx, { userId, since, before, limit: maxRows });
  const access = undigested.length ? (await getUserAccess(ctx, { userIds: [userId] })).get(userId) : undefined;
  if (!access) return [];

  const readable = await findReadableSubjectIds(access, undigested);
  const rows = undigested.filter((row) => readable.has(row.subjectId));
  if (rows.length === 0) return [];

  const contextNames = await findContextNames(rows.map((row) => ({ ...row, id: row.contextId })));
  const channels = await findChannelsMinimal(ctx, { channelIds: rows.map((row) => row.channelId) });

  const sections: DigestSection[] = [];
  for (const [channelId, channelRows] of Map.groupBy(rows, (row) => row.channelId)) {
    const visible = channelRows.slice(0, rowsPerChannel);
    sections.push({
      channelId,
      channelName: channels.get(channelId)?.name ?? '',
      lines: visible.map((row) => describeDigestRow(row.kind, contextNames.get(row.contextId) ?? '', lng)),
      overflow: Math.max(0, channelRows.length - visible.length),
    });
  }

  return sections;
}
