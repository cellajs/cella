import process from 'node:process';
import type { HealthStatus } from 'shared/health-status';
import { eventLoopLagLimitsMs, getEventLoopLagMs } from 'shared/service/event-loop-monitor';
import type { FullHealth } from 'shared/service/health-app';
import { resourceLimits } from '../constants';
import { type MetricsSnapshot, metrics } from '../services/cdc-metrics';
import { type ReplicationFailure, replicationState } from '../services/replication-state';
import { type ReplicationStatus, replicationStatus } from '../services/replication-status';
import { wsClient } from './websocket-client';

const limits = resourceLimits.health;

type WorkerHealthDetails = {
  replication: ReplicationStatus;
  lastAckedLsn: string | null;
  apiAwaySince: string | null;
  /** Whether Postgres reports the slot as read; null until the first poll of the slot. */
  slotActive: boolean | null;
  slotStatus: string | null;
  lagBytes: number | null;
  /** Time since the commit of the last source transaction read; null before the first. */
  lagMs: number | null;
  lastEventAt: string | null;
  failure: ReplicationFailure | null;
  /** What the setup check found wrong; CDC reads nothing until this is empty. */
  setupProblems: string[];
  messagesSent: number;
  eventLoopLagMs: number;
};

/** CDC's grade of itself, which its endpoint answers and the API is pushed. */
export interface WorkerGrade {
  status: HealthStatus;
  /** Why the status is not healthy, one identifier per rule that holds; the rules that make it unhealthy come first. */
  reasons: string[];
  details: WorkerHealthDetails;
}

interface HealthResponse {
  status: WorkerGrade['status'];
  reasons: string[];
  uptime: number;
  eventLoopLagMs: number;
  replication: { status: ReplicationStatus } & Omit<WorkerHealthDetails, 'replication' | 'messagesSent' | 'eventLoopLagMs'>;
  websocket: { connected: boolean; state: string; messagesSent: number; lastMessageAt: string | null };
  metrics: MetricsSnapshot;
}

function holding(rules: [holds: boolean, reason: string][]): string[] {
  return rules.filter(([holds]) => holds).map(([, reason]) => reason);
}

/**
 * One grade for the endpoint and the push to the API alike: the two never disagree.
 * Unhealthy needs a person or fails a deploy; degraded passes by itself, e.g. once the API comes back.
 */
export function gradeWorker(): WorkerGrade {
  const { failure, stalled, setupProblems, subscribed } = replicationState;
  const { lagBytes, slotActive, slotStatus } = metrics;
  const apiAwayMs = wsClient.apiAwaySince ? Date.now() - wsClient.apiAwaySince.getTime() : null;
  const eventLoopLagMs = getEventLoopLagMs();

  const unhealthy = holding([
    [setupProblems.length > 0, 'setup_problems'],
    [apiAwayMs !== null && apiAwayMs > limits.apiAwayUnhealthyMs, 'api_away'],
    [stalled, 'reading_again'],
    // The slot does not hold the WAL the worker needs any more, or is about to lose it.
    [slotStatus === 'lost' || slotStatus === 'unreserved', 'slot_lost'],
    [lagBytes !== null && lagBytes >= limits.walLagUnhealthyBytes, 'wal_lag_critical'],
    [eventLoopLagMs >= eventLoopLagLimitsMs.unhealthy, 'event_loop_lag'],
  ]);

  const degraded = holding([
    [apiAwayMs !== null, 'api_away'],
    // Between two reads, and while another worker still holds the slot during a deploy.
    [!subscribed && apiAwayMs === null && setupProblems.length === 0, 'replication_stopped'],
    [failure !== null, 'reading_again'],
    [subscribed && slotStatus !== null && slotActive === false, 'slot_inactive'],
    [lagBytes !== null && lagBytes >= limits.walLagDegradedBytes && lagBytes < limits.walLagUnhealthyBytes, 'wal_lag_high'],
    [eventLoopLagMs >= eventLoopLagLimitsMs.degraded, 'event_loop_lag'],
  ]);

  return {
    status: unhealthy.length > 0 ? 'unhealthy' : degraded.length > 0 ? 'degraded' : 'healthy',
    reasons: [...new Set([...unhealthy, ...degraded])],
    details: {
      replication: replicationStatus(),
      lastAckedLsn: replicationState.lastAckedLsn,
      apiAwaySince: wsClient.apiAwaySince?.toISOString() ?? null,
      slotActive,
      slotStatus,
      lagBytes,
      lagMs: replicationState.lagMs,
      lastEventAt: replicationState.lastEventAt?.toISOString() ?? null,
      failure,
      setupProblems,
      messagesSent: wsClient.messagesSent,
      eventLoopLagMs,
    },
  };
}

/** Body of `GET /health?depth=full`; answers 503 when unhealthy. */
export function getHealthResponse(): { response: HealthResponse; httpStatus: FullHealth['httpStatus'] } {
  const { status, reasons, details } = gradeWorker();
  const { replication, messagesSent, eventLoopLagMs, ...rest } = details;

  const response: HealthResponse = {
    status,
    reasons,
    uptime: Math.floor(process.uptime()),
    eventLoopLagMs,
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
