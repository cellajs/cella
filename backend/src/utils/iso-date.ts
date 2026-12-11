// review status:unreviewed

import type { TimeSpan } from '#/utils/time-span';

/** ISO 8601, e.g. "2025-02-18T12:34:56.789Z". */
export const getIsoDate = () => new Date().toISOString();

/** The ISO 8601 moment `timeSpan` from now. */
export const isoDateIn = (timeSpan: TimeSpan) => new Date(Date.now() + timeSpan.milliseconds()).toISOString();

/** The ISO 8601 moment `timeSpan` ago. */
export const isoDateAgo = (timeSpan: TimeSpan) => new Date(Date.now() - timeSpan.milliseconds()).toISOString();
