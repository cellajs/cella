// review:reviewed by:flipvanhaaren (2026-12-12, b567a0c0)

import { z } from 'zod';

export const healthStatusSchema = z.enum(['healthy', 'degraded', 'unhealthy']);

export type HealthStatus = z.infer<typeof healthStatusSchema>;

/** One service or dependency graded by a health response; measurements belong in metrics. */
const healthComponentSchema = z.object({
  status: healthStatusSchema,
  /** Short machine-readable reason when degraded or unhealthy; several are joined by commas. */
  reason: z.string().optional(),
});

export type HealthComponent = z.infer<typeof healthComponentSchema>;

/** Response body of `/health?depth=full` on every service; `status` is its worst component's. */
export const healthResponseSchema = z.object({
  status: healthStatusSchema,
  /** Seconds since the process started. */
  uptime: z.number(),
  version: z.string(),
  components: z.record(z.string(), healthComponentSchema),
});

export type HealthResponse = z.infer<typeof healthResponseSchema>;

/** Severity order of the statuses: a higher rank is worse. */
export const statusRank: Record<HealthStatus, number> = { healthy: 0, degraded: 1, unhealthy: 2 };

/** The worse of two statuses. */
export const worstStatus = (a: HealthStatus, b: HealthStatus): HealthStatus => (statusRank[a] >= statusRank[b] ? a : b);
