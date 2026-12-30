// review:unreviewed

import { type HealthComponent, type HealthStatus, worstStatus } from 'shared/health-status';
import { eventLoopDelayLimitsMs } from 'shared/service/event-loop-monitor';
import type { CdcHealthReport } from '#/lib/cdc-socket';

export { type HealthComponent, worstStatus } from 'shared/health-status';

/** Grade a Node service's own runtime from event-loop lag. */
export function gradeEventLoop(eventLoopDelayMs: number): HealthStatus {
  if (eventLoopDelayMs >= eventLoopDelayLimitsMs.unhealthy) return 'unhealthy';
  if (eventLoopDelayMs >= eventLoopDelayLimitsMs.degraded) return 'degraded';
  return 'healthy';
}

/** The `database` component from the connectivity check; an unreachable database is unhealthy. */
export const gradeDatabase = (connected: boolean): HealthComponent =>
  connected ? { status: 'healthy' } : { status: 'unhealthy', reason: 'database_unreachable' };

/** Age at which a CDC report counts as stale, which degrades the component; the API closes a CDC socket silent this long. */
export const cdcReportStaleMs = 45_000;

/** CDC's latest health report and its age; `health` is null when the report had a shape the API cannot read. */
export interface CdcReport {
  health: CdcHealthReport | null;
  ageMs: number;
}

/**
 * The `cdc` component: CDC's own grade and reasons unchanged, plus what only the API can tell.
 * @param connected - Whether CDC holds its socket to this process.
 * @param report - CDC's latest report, or null when none arrived on this connection.
 */
export function gradeCdc(connected: boolean, report: CdcReport | null): HealthComponent {
  if (!connected) return { status: 'unhealthy', reason: 'cdc_disconnected' };
  if (!report) return { status: 'degraded', reason: 'cdc_report_stale' };

  const { health, ageMs } = report;
  const stale = ageMs > cdcReportStaleMs;
  if (!health) return { status: 'degraded', reason: stale ? 'cdc_report_stale' : 'cdc_report_unreadable' };
  if (stale) return { status: worstStatus(health.status, 'degraded'), reason: ['cdc_report_stale', ...health.reasons].join(',') };
  return { status: health.status, reason: health.reasons.join(',') || undefined };
}
