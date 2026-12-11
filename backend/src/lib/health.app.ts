// review status:unreviewed

import type { HealthComponent } from '#/lib/health-grades';

/**
 * The app's components of the full health answer for the service that runs (pinned; apps list theirs), which `health.ts`
 * adds after its own: one under a name the template uses replaces the template's.
 */
export const appHealthComponents = async (): Promise<Record<string, HealthComponent>> => ({});
