// review:flipvanhaaren status:reviewed (2026-12-12, b567a0c0)

export type HealthStatus = 'healthy' | 'degraded' | 'unhealthy';

/** One service or dependency in the health envelope; `details` holds free-form diagnostics. */
export interface HealthComponent {
  status: HealthStatus;
  /** How the status was obtained: `local` self-check, service `push`, or active `probe`. */
  checkedVia?: 'local' | 'push' | 'probe';
  /** Age of the underlying data (ms), set for pushed/cached reports. */
  ageMs?: number | null;
  /** Round-trip latency of the check (ms), set for db/probe checks. */
  latencyMs?: number | null;
  /** Short machine-readable reason when degraded/unhealthy. */
  reason?: string;
  details?: Record<string, unknown>;
}

export interface HealthResponse {
  status: HealthStatus;
  uptime: number;
  components: Record<string, HealthComponent>;
}

/** Severity order of the statuses: a higher rank is worse. */
export const statusRank: Record<HealthStatus, number> = { healthy: 0, degraded: 1, unhealthy: 2 };

/** The worse of two statuses. */
export const worstStatus = (a: HealthStatus, b: HealthStatus): HealthStatus => (statusRank[a] >= statusRank[b] ? a : b);
