// review:unreviewed

import type { HealthComponent } from '#/lib/health-grades';

/** App-specific components for the full health response (pinned; apps list theirs); matching keys override template entries. */
export const appHealthComponents = async (): Promise<Record<string, HealthComponent>> => ({});
