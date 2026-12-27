// review:unreviewed

import { PgoutputPlugin } from 'pg-logical-replication';
import { cdcPublicationName } from '../constants';
import { env } from '../env';
import { cdcMetrics } from '../lib/cdc-metrics';
import { log } from '../lib/pino';
import { replicationState } from '../lib/replication-state';
import { startHealthReporter, stopHealthReporter } from '../network/health-reporter';
import { wsClient } from '../network/websocket-client';
import { drainBuffers } from './collect-message';
import { subscribeWithReconnect } from './replication';
import { loadSyncState, startCounterVerifySchedule, stopCounterVerifySchedule } from './sync-counters';

/** Starts the CDC service; pipeline stages are documented in `cdc/README.md`. */
export async function startCdc(): Promise<void> {
  log.info('CDC starting...', { publicationName: cdcPublicationName, slotName: env.CDC_SLOT_NAME });

  await loadSyncState().catch((error) => log.warn('Could not read the sync state', { err: error }));

  // Enable logical messages for provenance, acts, and recount fences.
  const plugin = new PgoutputPlugin({ protoVersion: 1, publicationNames: [cdcPublicationName], messages: true });

  startHealthReporter();
  wsClient.connect();
  cdcMetrics.startLagPolling();
  startCounterVerifySchedule();

  await subscribeWithReconnect(plugin);
}

/** Stops CDC after draining buffered changes while the API is reachable. */
export async function stopCdc(): Promise<void> {
  log.info('CDC stopping...');
  replicationState.stopping = true;
  stopHealthReporter();
  stopCounterVerifySchedule();
  cdcMetrics.stop();
  // Keep buffered changes in WAL for the next CDC process when the API is unreachable.
  if (wsClient.isConnected()) await drainBuffers();
  wsClient.close();
  await replicationState.client?.stop();
}
