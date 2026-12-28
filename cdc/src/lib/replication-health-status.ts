// review:unreviewed

import { wsClient } from '../network/websocket-client';
import { replicationState } from './replication-state';

/** `active`: reading WAL; `paused`: API unreachable; `stopped`: no active subscription. */
export type ReplicationStatus = 'active' | 'paused' | 'stopped';

/** Current replication status reported to health and metrics. */
export function replicationStatus(): ReplicationStatus {
  if (wsClient.apiAwaySince) return 'paused';
  return replicationState.subscribed ? 'active' : 'stopped';
}
