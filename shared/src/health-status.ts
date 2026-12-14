// review:reviewed by:flipvanhaaren (2026-12-12, b567a0c0)

import { z } from 'zod';

const healthStatusSchema = z.enum(['healthy', 'degraded', 'unhealthy']);

export type HealthStatus = z.infer<typeof healthStatusSchema>;

const componentFields = {
  status: healthStatusSchema,
  /** Short machine-readable reason when degraded/unhealthy. */
  reason: z.string().optional(),
  details: z.record(z.string(), z.unknown()).optional(),
};

/** One service or dependency in the health envelope; `details` holds free-form diagnostics. */
const healthComponentSchema = z.discriminatedUnion('checkedVia', [
  /** A self-check: a cached one sets `ageMs`, a database check `latencyMs`. */
  z.object({
    ...componentFields,
    checkedVia: z.literal('local'),
    ageMs: z.number().nullable().optional(),
    latencyMs: z.number().nullable().optional(),
  }),
  /** A service's report: `ageMs` is the age of its data, in ms. */
  z.object({ ...componentFields, checkedVia: z.literal('push'), ageMs: z.number().nullable() }),
  /** An active check: `latencyMs` is its round trip, in ms. */
  z.object({ ...componentFields, checkedVia: z.literal('probe'), latencyMs: z.number() }),
]);

export type HealthComponent = z.infer<typeof healthComponentSchema>;

export const healthResponseSchema = z.object({
  status: healthStatusSchema,
  uptime: z.number(),
  components: z.record(z.string(), healthComponentSchema),
});

export type HealthResponse = z.infer<typeof healthResponseSchema>;

/** Severity order of the statuses: a higher rank is worse. */
export const statusRank: Record<HealthStatus, number> = { healthy: 0, degraded: 1, unhealthy: 2 };

/** The worse of two statuses. */
export const worstStatus = (a: HealthStatus, b: HealthStatus): HealthStatus => (statusRank[a] >= statusRank[b] ? a : b);
