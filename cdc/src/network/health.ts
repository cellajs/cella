// review:unreviewed

import type { HealthComponent, HealthStatus } from 'shared/health-status';
import { eventLoopDelayLimitsMs, getEventLoopDelayMs } from 'shared/service/event-loop-monitor';
import { resourceLimits } from '../constants';
import { cdcMetrics } from '../lib/cdc-metrics';
import { type ReplicationStatus, replicationStatus } from '../lib/replication-health-status';
import { type ReplicationFailure, replicationState } from '../lib/replication-state';
import { wsClient } from './websocket-client';

const limits = resourceLimits.health;

// biome-ignore lint/style/useConsistentTypeDefinitions: an interface has no index signature, which the report's loose object asks for
type HealthDetails = {
  replication: ReplicationStatus;
  lastAckedLsn: string | null;
  apiAwaySince: string | null;
  /** Whether Postgres reports the replication slot as active (null until first poll). */
  slotActive: boolean | null;
  slotStatus: string | null;
  lagBytes: number | null;
  /** Elapsed ms since last source transaction commit (null until first transaction). */
  lagMs: number | null;
  lastChangeAt: string | null;
  failure: ReplicationFailure | null;
  /** Setup validation errors; CDC does not subscribe while non-empty. */
  setupProblems: string[];
  messagesSent: number;
  eventLoopDelayMs: number;
};

/** Health grade returned by `/health` and sent in health reports to the API. */
export interface HealthGrade {
  status: HealthStatus;
  /** Active degradation/unhealthy rule identifiers, unhealthy rules first. */
  reasons: string[];
  details: HealthDetails;
}

function holding(rules: [holds: boolean, reason: string][]): string[] {
  return rules.filter(([holds]) => holds).map(([, reason]) => reason);
}

/**
 * Computes CDC's health grade for both `/health` and API health reports.
 * Unhealthy requires intervention or fails deploys; degraded recovers automatically.
 */
export function gradeHealth(): HealthGrade {
  const { failure, stuck, setupProblems, subscribed } = replicationState;
  const { lagBytes, slotActive, slotStatus } = cdcMetrics;
  const apiAwayMs = wsClient.apiAwaySince ? Date.now() - wsClient.apiAwaySince.getTime() : null;
  const eventLoopDelayMs = getEventLoopDelayMs();

  const unhealthyReasons = holding([
    [setupProblems.length > 0, 'setup_problems'],
    [apiAwayMs !== null && apiAwayMs > limits.apiAwayUnhealthyMs, 'api_away'],
    [stuck, 'reading_again'],
    // Slot lost needed WAL or is about to lose it.
    [slotStatus === 'lost' || slotStatus === 'unreserved', 'slot_lost'],
    [lagBytes !== null && lagBytes >= limits.walLagUnhealthyBytes, 'wal_lag_critical'],
    [eventLoopDelayMs >= eventLoopDelayLimitsMs.unhealthy, 'event_loop_lag'],
  ]);

  const degradedReasons = holding([
    [apiAwayMs !== null, 'api_away'],
    // Between reconnects or while another CDC instance holds the slot during a deploy.
    [!subscribed && apiAwayMs === null && setupProblems.length === 0, 'replication_stopped'],
    [failure !== null, 'reading_again'],
    [subscribed && slotStatus !== null && slotActive === false, 'slot_inactive'],
    [lagBytes !== null && lagBytes >= limits.walLagDegradedBytes && lagBytes < limits.walLagUnhealthyBytes, 'wal_lag_high'],
    [eventLoopDelayMs >= eventLoopDelayLimitsMs.degraded, 'event_loop_lag'],
  ]);

  return {
    status: unhealthyReasons.length > 0 ? 'unhealthy' : degradedReasons.length > 0 ? 'degraded' : 'healthy',
    reasons: [...new Set([...unhealthyReasons, ...degradedReasons])],
    details: {
      replication: replicationStatus(),
      lastAckedLsn: replicationState.lastAckedLsn,
      apiAwaySince: wsClient.apiAwaySince?.toISOString() ?? null,
      slotActive,
      slotStatus,
      lagBytes,
      lagMs: replicationState.lagMs,
      lastChangeAt: replicationState.lastChangeAt?.toISOString() ?? null,
      failure,
      setupProblems,
      messagesSent: wsClient.messagesSent,
      eventLoopDelayMs,
    },
  };
}

/** Returns CDC's component entry for `/health?depth=full`. */
export function healthComponents(): Record<string, HealthComponent> {
  const { status, reasons } = gradeHealth();
  return { cdc: { status, reason: reasons.length ? reasons.join(',') : undefined } };
}
