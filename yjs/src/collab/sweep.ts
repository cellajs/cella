// review:unreviewed

import type { YjsDocRef } from 'shared';
import { docKey, resourceLimits } from '../constants';
import { findOrphanedLogs } from '../data/storage';
import { log } from '../lib/pino';
import { finishOrphan } from './sessions';

/** The sweep under way on this relay, if any: a run that comes due meanwhile joins it. */
let running: Promise<void> | null = null;

/**
 * Finishes the log of each document no session stamped within the finish grace, like an idle session's finish.
 * A log the backend did not materialize keeps its rows for a later sweep.
 */
export function materializeOrphanedLogs(): Promise<void> {
  running ??= sweepOnce().finally(() => {
    running = null;
  });
  return running;
}

async function sweepOnce(): Promise<void> {
  let orphaned: YjsDocRef[];
  try {
    orphaned = await findOrphanedLogs(resourceLimits.session.finishDelayMs);
  } catch (err) {
    log.warn('Orphaned logs: listing them failed', { err });
    return;
  }
  if (orphaned.length === 0) return;

  log.info(`Orphaned logs: found ${orphaned.length} document(s) with a log not materialized`);

  for (const doc of orphaned) {
    if ((await finishOrphan(doc)) === 'retry') log.error(`Orphaned logs: log not materialized for ${docKey(doc)}, keeping it`);
  }
}

/**
 * Sweeps every `session.finishDelayMs`: a document edited over HTTP alone is folded 5 to 10 minutes after its last post.
 * @returns A function that stops the sweeps.
 */
export function startOrphanedLogsTimer(): () => void {
  const timer = setInterval(() => {
    materializeOrphanedLogs().catch((err) => log.warn('Sweep failed', { err }));
  }, resourceLimits.session.finishDelayMs).unref();
  return () => clearInterval(timer);
}
