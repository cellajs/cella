// review:unreviewed

import type { YjsDocRef } from 'shared';
import { docKey, resourceLimits } from '../constants';
import { findOrphanedLogs } from '../data/storage';
import { log } from '../lib/pino';
import { finishOrphan } from './sessions';

/** In-flight sweep promise; concurrent callers reuse it. */
let running: Promise<void> | null = null;

/** Compacts and materializes logs whose documents have no active session stamp within `finishDelayMs`. */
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

/** Starts periodic orphan log sweeps every `session.finishDelayMs`; returns a stop function. */
export function startOrphanedLogsTimer(): () => void {
  const timer = setInterval(() => {
    materializeOrphanedLogs().catch((err) => log.warn('Sweep failed', { err }));
  }, resourceLimits.session.finishDelayMs).unref();
  return () => clearInterval(timer);
}
