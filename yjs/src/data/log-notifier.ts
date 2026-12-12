// review status:unreviewed

import type { YjsDocKey } from 'shared';
import { type LogNotice, yjsLogNoticeMaxIds } from '#/modules/yjs/helpers/yjs-log';
import { notifyYjsLog } from '#/modules/yjs/operations/notify-yjs-log';
import { docKey, resourceLimits } from '../constants';
import { log } from '../lib/pino';
import { db } from './db';

type SendNotices = (notices: LogNotice[]) => Promise<void>;

/**
 * Batches committed appends into one notice per document, sent `delayMs` after the batch's first row.
 * One send runs at a time: a send waiting on the cluster-wide notify lock holds a pool connection the appends need.
 */
export function createLogNotifier(send: SendNotices, delayMs: number) {
  const pending = new Map<string, { doc: YjsDocKey; ids: number[] }>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let sending: Promise<void> | undefined;

  const arm = (): void => {
    if (timer || sending || pending.size === 0) return;
    timer = setTimeout(() => void flush(), delayMs);
    // A batch never keeps the process alive: shutdown flushes it before the pool closes.
    timer.unref();
  };

  const sendPending = async (): Promise<void> => {
    const notices: LogNotice[] = [];
    for (const { doc, ids } of pending.values()) {
      for (let at = 0; at < ids.length; at += yjsLogNoticeMaxIds) {
        notices.push({
          tenantId: doc.tenantId,
          entityType: doc.entityType,
          entityId: doc.entityId,
          logIds: ids.slice(at, at + yjsLogNoticeMaxIds),
        });
      }
    }
    pending.clear();
    try {
      await send(notices);
    } catch (err) {
      log.warn(`Announcing ${notices.length} Yjs log notices failed: other relays catch their rows up later`, { err });
    }
  };

  const flush = async (): Promise<void> => {
    clearTimeout(timer);
    timer = undefined;
    while (sending) await sending;
    if (pending.size === 0) return;
    sending = sendPending().finally(() => {
      sending = undefined;
      arm();
    });
    await sending;
  };

  /** Queues a committed row of `doc`. */
  const queue = (doc: YjsDocKey, id: number): void => {
    const key = docKey(doc);
    const entry = pending.get(key);
    if (entry) entry.ids.push(id);
    else pending.set(key, { doc, ids: [id] });
    arm();
  };

  return { queue, flush };
}

/** Each batch is one `pg_notify` statement on the pool, in a transaction of its own. */
export const logNotifier = createLogNotifier((notices) => notifyYjsLog({ var: { db } }, { notices }), resourceLimits.logNotices.delayMs);
