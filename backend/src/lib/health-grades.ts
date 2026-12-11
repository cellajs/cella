// review status:unreviewed

import { type HealthComponent, type HealthStatus, worstStatus } from 'shared/health-status';
import { eventLoopDelayLimitsMs } from 'shared/service/event-loop-monitor';
import type { CdcHealthReport } from '#/lib/cdc-socket';

export { type HealthComponent, type HealthResponse, type HealthStatus, worstStatus } from 'shared/health-status';

/** The worst status among the components: one unhealthy component, a service's included, makes the rollup unhealthy. */
export const rollupStatus = (components: Record<string, HealthComponent>): HealthStatus =>
  Object.values(components).reduce<HealthStatus>((status, component) => worstStatus(status, component.status), 'healthy');

/** Grade a Node service's own runtime from event-loop lag. */
export function gradeEventLoop(eventLoopDelayMs: number): HealthStatus {
  if (eventLoopDelayMs >= eventLoopDelayLimitsMs.unhealthy) return 'unhealthy';
  if (eventLoopDelayMs >= eventLoopDelayLimitsMs.degraded) return 'degraded';
  return 'healthy';
}

/** The `api` component: this process graded by its event-loop lag, with its memory in MB. */
export const gradeApi = (eventLoopDelayMs: number, memory: NodeJS.MemoryUsage): HealthComponent => ({
  status: gradeEventLoop(eventLoopDelayMs),
  checkedVia: 'local',
  details: {
    eventLoopDelayMs,
    rssMb: Math.round(memory.rss / 1024 / 1024),
    heapUsedMb: Math.round(memory.heapUsed / 1024 / 1024),
    heapTotalMb: Math.round(memory.heapTotal / 1024 / 1024),
  },
});

/** The `database` component from the connectivity check; an unreachable database is unhealthy. */
export const gradeDatabase = (connected: boolean, latencyMs: number | null): HealthComponent =>
  connected
    ? { status: 'healthy', checkedVia: 'local', latencyMs }
    : { status: 'unhealthy', checkedVia: 'local', latencyMs: null, reason: 'database_unreachable' };

/** Age at which a CDC report counts as stale, which degrades the component. */
export const cdcReportStaleMs = 45_000;

/** The CDC socket as the API holds it. */
export interface CdcSocketSnapshot {
  cdcConnected: boolean;
  lastMessageAt: string | null;
  messagesReceived: number;
  parseErrors: number;
}

/** CDC's latest health report and its age; `health` is null when the report had a shape the API cannot read. */
export interface CdcReport {
  health: CdcHealthReport | null;
  ageMs: number;
}

/**
 * The `cdc` component: CDC's own grade and reasons unchanged, plus what only the API can tell.
 * @param report - CDC's latest report, or null when none arrived on this connection.
 */
export function gradeCdc(socket: CdcSocketSnapshot, report: CdcReport | null): HealthComponent {
  const counts = { messages: socket.messagesReceived, parseErrors: socket.parseErrors };
  const ageMs = report?.ageMs ?? null;

  if (!socket.cdcConnected) {
    const details = { wsConnected: false, lastMessageAt: socket.lastMessageAt, ...counts };
    return { status: 'unhealthy', checkedVia: 'push', ageMs, reason: 'cdc_disconnected', details };
  }

  const health = report?.health ?? null;
  const stale = !report || report.ageMs > cdcReportStaleMs;
  const ownReason = stale ? 'cdc_report_stale' : health ? null : 'cdc_report_unreadable';
  const reasons = [...(ownReason ? [ownReason] : []), ...(health?.reasons ?? [])];

  // The diagnostics are public, and a flush failure's message carries the failed SQL: CDC's log keeps it.
  const { failure, ...cdcDetails } = health?.details ?? {};
  const publicFailure = failure ? { failure: Object.fromEntries(Object.entries(failure).filter(([key]) => key !== 'error')) } : {};

  return {
    status: worstStatus(health?.status ?? 'degraded', ownReason ? 'degraded' : 'healthy'),
    checkedVia: 'push',
    ageMs,
    reason: reasons.length ? reasons.join(',') : undefined,
    details: { wsConnected: true, ...cdcDetails, ...publicFailure, ...counts },
  };
}

/** A probe that reached the service carries its health body; a failed probe carries its reason. */
export type ProbeResult = { ok: true; latencyMs: number; body: Record<string, unknown> } | { ok: false; latencyMs: number; reason: string };

/** Grades an active probe of a service's `/health?depth=full`; an unreachable service is `unhealthy` here. */
export function gradeProbe(result: ProbeResult, extractDetails: (body: Record<string, unknown>) => Record<string, unknown>): HealthComponent {
  if (!result.ok) return { status: 'unhealthy', checkedVia: 'probe', latencyMs: result.latencyMs, reason: result.reason };
  const reported = result.body.status;
  const details = extractDetails(result.body);
  if (reported === 'healthy' || reported === 'degraded') return { status: reported, checkedVia: 'probe', latencyMs: result.latencyMs, details };
  const reason = reported === 'unhealthy' ? undefined : 'status_unknown';
  return { status: 'unhealthy', checkedVia: 'probe', latencyMs: result.latencyMs, reason, details };
}
