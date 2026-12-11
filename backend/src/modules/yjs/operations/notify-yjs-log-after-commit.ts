// review status:unreviewed

import { baseDb } from '#/db/db';
import type { LogNotice } from '#/modules/yjs/helpers/yjs-log';
import { notifyYjsLog } from '#/modules/yjs/operations/notify-yjs-log';
import { log } from '#/utils/logger';

/**
 * Notifies the relays once an append commits: Postgres runs notifying commits one at a time.
 * Never throws: the row is committed, and a live collab session gets the row at its next live stamp, compaction or handshake.
 */
export async function notifyYjsLogAfterCommit(notice: LogNotice): Promise<void> {
  try {
    await notifyYjsLog({ var: { db: baseDb } }, { notices: [notice] });
  } catch (err) {
    log.warn('Notifying the relays of a Yjs log row failed: live collab sessions get it at their next live stamp', {
      entityType: notice.entityType,
      entityId: notice.entityId,
      err,
    });
  }
}
