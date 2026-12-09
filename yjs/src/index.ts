import { appConfig } from 'shared';
import { setupGracefulShutdown } from 'shared/service/service-lifecycle';
import { waitForBackend } from 'shared/service/wait-for-backend';
import { onLogNotice, relayUnseenEverywhere } from './collab/relay';
import { materializeOrphanedLogs, startPeriodicSweep } from './collab/sweep';
import { startLogListener } from './data/listener';
import { env } from './env';
import { log } from './lib/pino';
import { otel } from './lib/tracing';
import { closeWsServer, startWsServer } from './server/ws-server';

let stopSweep: (() => void) | undefined;

/** `inProcess` marks the backend's single-VM boot, where the API's cleanup calls `stopYjsRelay`. */
export async function startYjsRelay(options: { inProcess?: boolean } = {}): Promise<void> {
  if (appConfig.services.yjs.enabled === false) {
    log.info('Yjs server disabled by appConfig');
    return;
  }

  // Starts first so the container platform sees an open port before waitForBackend runs.
  startWsServer();
  // Outside writes and other relays' appends reach live sessions through the log listener.
  if (!env.NODB) startLogListener(onLogNotice, relayUnseenEverywhere);

  if (!options.inProcess) {
    otel.start();
    otel.verifyConnection();
  }

  // Logs no session holds (a relay crash, an HTTP post) are written at boot and every `yjsFinishDelayMs` after.
  stopSweep = env.NODB ? undefined : startPeriodicSweep();

  if (!options.inProcess) {
    setupGracefulShutdown({
      name: 'yjs',
      cleanup: async () => {
        await stopYjsRelay();
        await otel.shutdown();
      },
      flush: otel.forceFlush,
      log: (msg) => log.info(msg),
    });
  }

  if (env.NODB) return;
  if (env.NODE_ENV === 'development' && !options.inProcess) {
    // A timeout here must not crash the process: the server already listens and serves once the backend is up.
    waitForBackend()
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
