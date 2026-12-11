// review status:unreviewed

import { wsClient } from '../network/websocket-client';
import { replicationState } from './replication-state';

/** `active`: reading the stream. `paused`: the API is away, so nothing is recorded. `stopped`: no subscription. */
export type ReplicationStatus = 'active' | 'paused' | 'stopped';

/** The status CDC publishes. */
export function replicationStatus(): ReplicationStatus {
  if (wsClient.apiAwaySince) return 'paused';
  return replicationState.subscribed ? 'active' : 'stopped';
}
