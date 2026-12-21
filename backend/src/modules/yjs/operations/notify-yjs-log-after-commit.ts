// review:unreviewed

import { baseDb } from '#/db/db';
import type { LogNotice } from '#/modules/yjs/helpers/yjs-log';
import { notifyYjsLog } from '#/modules/yjs/operations/notify-yjs-log';
import { log } from '#/utils/logger';

/** Notifies relays after commit without throwing; active sessions still receive committed rows on next stamp, compaction, or handshake. */
export async function notifyYjsLogAfterCommit(notice: LogNotice): Promise<void> {
  try {
    await notifyYjsLog({ var: { db: baseDb } }, { notices: [notice] });
  } catch (err) {
    log.warn('Notifying the relays of a Yjs log row failed: open collab sessions get it at their next active stamp', {
      entityType: notice.entityType,
      entityId: notice.entityId,
      err,
    });
  }
}
