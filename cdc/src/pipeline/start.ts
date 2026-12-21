// review:unreviewed

import { PgoutputPlugin } from 'pg-logical-replication';
import { cdcPublicationName } from '../constants';
import { env } from '../env';
import { metrics } from '../lib/cdc-metrics';
import { log } from '../lib/pino';
import { replicationState } from '../lib/replication-state';
import { startHealthReporter, stopHealthReporter } from '../network/health-reporter';
import { wsClient } from '../network/websocket-client';
import { drainBuffers } from './collect-message';
import { subscribeWithReconnect } from './replication';
import { readSyncState, startCounterVerifySchedule, stopCounterVerifySchedule } from './verify';

/** Starts CDC; its pipeline stages are documented in `cdc/README.md`. */
export async function startCdc(): Promise<void> {
  log.info('CDC starting...', { publicationName: cdcPublicationName, slotName: env.CDC_SLOT_NAME });

  await readSyncState().catch((error) => log.warn('Could not read the sync state', { err: error }));

  // Logical messages are read too: a recount marks its place in the stream with one.
  const plugin = new PgoutputPlugin({ protoVersion: 1, publicationNames: [cdcPublicationName], messages: true });

  startHealthReporter();
  wsClient.connect();
  metrics.startLagPolling();
  startCounterVerifySchedule();

  await subscribeWithReconnect(plugin);
}

/** Stops CDC; buffered changes are recorded first, while the API can still take them. */
export async function stopCdc(): Promise<void> {
  log.info('CDC stopping...');
  replicationState.stopping = true;
  stopHealthReporter();
  stopCounterVerifySchedule();
  metrics.stop();
  // Without the API what is buffered stays in the WAL for the next CDC process.
  if (wsClient.isConnected()) await drainBuffers();
  wsClient.close();
  await replicationState.client?.stop();
}
