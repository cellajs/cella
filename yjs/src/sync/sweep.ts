import type { YjsDocScope } from 'shared';
import { docKey, yjsFinishDelayMs } from '../constants';
import { findStaleDocuments } from '../data/storage';
import { log } from '../lib/pino';
import { finishOrphan } from './session-manager';

/** The sweep under way on this relay, if any: a run that comes due meanwhile joins it. */
let running: Promise<void> | null = null;

/**
 * Finishes the log of each document no session stamped within the finish grace, like an idle session's finish.
 * A log the backend did not write keeps its rows for a later sweep.
 */
export function materializeOrphanedLogs(): Promise<void> {
  running ??= sweepOnce().finally(() => {
    running = null;
  });
  return running;
}

async function sweepOnce(): Promise<void> {
  let stale: YjsDocScope[];
  try {
    stale = await findStaleDocuments(yjsFinishDelayMs);
  } catch (err) {
    log.warn('Orphaned logs: listing stale docs failed', { err });
    return;
  }
  if (stale.length === 0) return;

  log.info(`Orphaned logs: found ${stale.length} document(s) with an unwritten log`);

  for (const doc of stale) {
    if ((await finishOrphan(doc)) === 'retry') log.error(`Orphaned logs: log not written for ${docKey(doc)}, keeping it`);
  }
}

/**
 * Sweeps every yjsFinishDelayMs: a document edited over HTTP alone is folded 5 to 10 minutes after its last post.
 * @returns A function that stops the sweeps.
 */
export function startPeriodicSweep(): () => void {
  const timer = setInterval(() => {
    materializeOrphanedLogs().catch((err) => log.warn('Sweep failed', { err }));
  }, yjsFinishDelayMs).unref();
  return () => clearInterval(timer);
}
