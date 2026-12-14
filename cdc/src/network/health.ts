// review:unreviewed

import process from 'node:process';
import type { HealthStatus } from 'shared/health-status';
import { eventLoopDelayLimitsMs, getEventLoopDelayMs } from 'shared/service/event-loop-monitor';
import type { FullHealth } from 'shared/service/health-app';
import { resourceLimits } from '../constants';
import { type MetricsSnapshot, metrics } from '../lib/cdc-metrics';
import { type ReplicationFailure, replicationState } from '../lib/replication-state';
import { type ReplicationStatus, replicationStatus } from '../lib/replication-status';
import { wsClient } from './websocket-client';

const limits = resourceLimits.health;

// biome-ignore lint/style/useConsistentTypeDefinitions: an interface has no index signature, which the report's loose object asks for
type HealthDetails = {
  replication: ReplicationStatus;
  lastAckedLsn: string | null;
  apiAwaySince: string | null;
  /** Whether Postgres reports the slot as read; null until the first poll of the slot. */
  slotActive: boolean | null;
  slotStatus: string | null;
  lagBytes: number | null;
  /** Time since the commit of the last source transaction read; null before the first. */
  lagMs: number | null;
  lastChangeAt: string | null;
  failure: ReplicationFailure | null;
  /** What the setup check found wrong; CDC reads nothing until this is empty. */
  setupProblems: string[];
  messagesSent: number;
  eventLoopDelayMs: number;
};

/** CDC's grade of itself, which its endpoint answers and its health report carries to the API. */
export interface HealthGrade {
  status: HealthStatus;
  /** Why the status is not healthy, one identifier per rule that holds; the rules that make it unhealthy come first. */
  reasons: string[];
  details: HealthDetails;
}

interface CdcHealthResponse {
  status: HealthGrade['status'];
  reasons: string[];
  uptime: number;
  eventLoopDelayMs: number;
  replication: { status: ReplicationStatus } & Omit<HealthDetails, 'replication' | 'messagesSent' | 'eventLoopDelayMs'>;
  websocket: { connected: boolean; state: string; messagesSent: number; lastMessageAt: string | null };
  metrics: MetricsSnapshot;
}

function holding(rules: [holds: boolean, reason: string][]): string[] {
  return rules.filter(([holds]) => holds).map(([, reason]) => reason);
}

/**
 * One grade for the endpoint and the health report to the API alike: the two never disagree.
 * Unhealthy needs a person or fails a deploy; degraded passes by itself, e.g. once the API comes back.
 */
export function gradeHealth(): HealthGrade {
  const { failure, stuck, setupProblems, subscribed } = replicationState;
  const { lagBytes, slotActive, slotStatus } = metrics;
  const apiAwayMs = wsClient.apiAwaySince ? Date.now() - wsClient.apiAwaySince.getTime() : null;
  const eventLoopDelayMs = getEventLoopDelayMs();

  const unhealthyReasons = holding([
    [setupProblems.length > 0, 'setup_problems'],
    [apiAwayMs !== null && apiAwayMs > limits.apiAwayUnhealthyMs, 'api_away'],
    [stuck, 'reading_again'],
    // The slot does not hold the WAL CDC needs any more, or is about to lose it.
    [slotStatus === 'lost' || slotStatus === 'unreserved', 'slot_lost'],
    [lagBytes !== null && lagBytes >= limits.walLagUnhealthyBytes, 'wal_lag_critical'],
    [eventLoopDelayMs >= eventLoopDelayLimitsMs.unhealthy, 'event_loop_lag'],
  ]);

  const degradedReasons = holding([
    [apiAwayMs !== null, 'api_away'],
    // Between two reads, and while another CDC process still holds the slot during a deploy.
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

/** Body of `GET /health?depth=full`; answers 503 when unhealthy. */
export function getHealthResponse(): { response: CdcHealthResponse; httpStatus: FullHealth['httpStatus'] } {
  const { status, reasons, details } = gradeHealth();
  const { replication, messagesSent, eventLoopDelayMs, ...rest } = details;

  const response: CdcHealthResponse = {
    status,
    reasons,
    uptime: Math.floor(process.uptime()),
    eventLoopDelayMs,
    replication: { status: replication, ...rest },
    websocket: {
      connected: wsClient.isConnected(),
      state: wsClient.state,
      messagesSent,
      lastMessageAt: wsClient.lastMessageAt?.toISOString() ?? null,
    },
    metrics: metrics.getSnapshot(),
  };

  return { response, httpStatus: status === 'unhealthy' ? 503 : 200 };
}
