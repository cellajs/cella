// review:unreviewed

import type { YjsDocKey } from 'shared';
import { chunks } from 'shared/utils/chunks';
import { type LogNotice, yjsLogNoticeMaxIds } from '#/modules/yjs/helpers/yjs-log';
import { notifyYjsLog } from '#/modules/yjs/operations/notify-yjs-log';
import { docKey, resourceLimits } from '../constants';
import { log } from '../lib/pino';
import { db } from './db';

type SendNotices = (notices: LogNotice[]) => Promise<void>;

/** Creates a debounced, single-flight notifier that batches committed log ids per document. */
export function createLogNotifier(send: SendNotices, delayMs: number) {
  const pending = new Map<string, { doc: YjsDocKey; ids: number[] }>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let sending: Promise<void> | undefined;

  const arm = (): void => {
    if (timer || sending || pending.size === 0) return;
    timer = setTimeout(() => void flush(), delayMs);
    // Do not keep the process alive; shutdown flushes pending notices explicitly.
    timer.unref();
  };

  const sendPending = async (): Promise<void> => {
    const notices: LogNotice[] = [];
    for (const { doc, ids } of pending.values()) {
      for (const logIds of chunks(ids, yjsLogNoticeMaxIds)) {
        notices.push({ organizationId: doc.organizationId, entityType: doc.entityType, entityId: doc.entityId, logIds });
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

  const queue = (doc: YjsDocKey, id: number): void => {
    const key = docKey(doc);
    const entry = pending.get(key);
    if (entry) entry.ids.push(id);
    else pending.set(key, { doc, ids: [id] });
    arm();
  };

  return { queue, flush };
}

/** Shared notifier sending batched `pg_notify` calls on the relay pool. */
export const logNotifier = createLogNotifier((notices) => notifyYjsLog({ var: { db } }, { notices }), resourceLimits.logNotices.delayMs);
