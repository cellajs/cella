// review status:unreviewed

import './lib/tracing'; // the relay's gauges, also where the API process hosts the relay under `singleVM`
import { waitForApi } from 'shared/service/wait-for-api';
import { catchUpEverySession, onLogNotice } from './collab/relay';
import { materializeOrphanedLogs, startPeriodicSweep } from './collab/sweep';
import { startLogListener } from './data/listener';
import { env } from './env';
import { log } from './lib/pino';
import { closeWsServer, startWsServer } from './server/ws-server';

let stopSweep: (() => void) | undefined;

/** Starts the relay, in its own process or in the API process under `singleVM`. */
export async function startYjsRelay(): Promise<void> {
  // Starts first so the container platform sees an open port before waitForApi runs.
  startWsServer();
  // Outside writes and other relays' appends reach live sessions through the log listener.
  if (!env.NODB) startLogListener(onLogNotice, catchUpEverySession);

  // Logs no session holds (a relay crash, an HTTP post) are saved at boot and every `yjsFinishDelayMs` after.
  stopSweep = env.NODB ? undefined : startPeriodicSweep();

  if (env.NODB) return;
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

/** Stops the periodic sweep first, then every socket and the relay's database connections. */
export async function stopYjsRelay(): Promise<void> {
  stopSweep?.();
  await closeWsServer();
}
