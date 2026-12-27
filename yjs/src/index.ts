// review:reviewed by:flipvanhaaren (2026-12-12, 4d771bb6)

import './lib/tracing'; // Registers OTel gauges, including when hosted inside the API process under singleVM.
import { appConfig } from 'shared';
import { waitForApi } from 'shared/service/wait-for-api';
import { validateLogin } from '#/db/create-pg-connection';
import { materializeOrphanedLogs, startOrphanedLogsTimer } from './collab/orphaned-logs';
import { catchUpEverySession, onLogNotice } from './collab/relay';
import { db } from './data/db';
import { startLogListener } from './data/listener';
import { log } from './lib/pino';
import { closeWsServer, startWsServer } from './server/ws-server';

let stopOrphanedLogsTimer: (() => void) | undefined;

/** Starts the WebSocket server, log listener, and orphan log sweep. */
export async function startYjsRelay(): Promise<void> {
  // In dev, API migrations may not have created yjs_role yet.
  if (!appConfig.isDevStack) await validateLogin(db, 'yjs_role');

  // Bind the port first to satisfy container readiness checks before waitForApi runs.
  startWsServer();

  startLogListener(onLogNotice, catchUpEverySession);

  stopOrphanedLogsTimer = startOrphanedLogsTimer();

  if (appConfig.isDevStack) {
    // Do not crash on timeout; the server is already listening.
    waitForApi()
      .then(() => materializeOrphanedLogs())
      .catch((err) => {
        log.warn('Backend not ready: orphaned logs wait for the periodic run', { err });
      });
  } else {
    materializeOrphanedLogs().catch((err) => log.warn('Materializing orphaned logs at startup failed', { err }));
  }
}

/** Stops the orphan sweep timer, closes all WebSockets, and drains database connections. */
export async function stopYjsRelay(): Promise<void> {
  stopOrphanedLogsTimer?.();
  await closeWsServer();
}
