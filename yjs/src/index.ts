// review:reviewed by:flipvanhaaren (2026-12-12, 4d771bb6)

import './lib/tracing'; // the relay's gauges, also where the API process hosts the relay under `singleVM`
import { waitForApi } from 'shared/service/wait-for-api';
import { validateLogin } from '#/db/create-connection';
import { catchUpEverySession, onLogNotice } from './collab/relay';
import { materializeOrphanedLogs, startOrphanedLogsTimer } from './collab/sweep';
import { db } from './data/db';
import { startLogListener } from './data/listener';
import { env } from './env';
import { log } from './lib/pino';
import { closeWsServer, startWsServer } from './server/ws-server';

let stopOrphanedLogsTimer: (() => void) | undefined;

export async function startYjsRelay(): Promise<void> {
  // In development the API's migrations may still have to create the login.
  if (env.NODE_ENV !== 'development') await validateLogin(db, 'yjs_role');

  // Ahead of the rest: the container platform sees an open port before waitForApi runs.
  startWsServer();

  // Outside writes and other relays' appends reach open sessions through the log listener.
  startLogListener(onLogNotice, catchUpEverySession);

  // Logs no session holds (a relay crash, an HTTP post) are materialized at boot and every `session.finishDelayMs` after.
  stopOrphanedLogsTimer = startOrphanedLogsTimer();

  if (env.NODE_ENV === 'development') {
    // A timeout here must not crash the process: the server already listens and serves once the backend is up.
    waitForApi()
      .then(() => materializeOrphanedLogs())
      .catch((err) => {
        log.warn('Backend not ready: orphaned logs wait for the periodic run', { err });
      });
  } else {
    materializeOrphanedLogs().catch((err) => log.warn('Materializing orphaned logs at startup failed', { err }));
  }
}

/** Stops the orphaned logs timer first, then every socket and the relay's database connections. */
export async function stopYjsRelay(): Promise<void> {
  stopOrphanedLogsTimer?.();
  await closeWsServer();
}
