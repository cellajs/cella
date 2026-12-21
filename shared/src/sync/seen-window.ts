// review:unreviewed

import { appConfig } from '../config-builder/app-config.ts';

/** How far back an entity counts as unseen; server and client must share it, or badges miscount with no error. */
export const seenWindowMs = appConfig.retention.activityDays * 24 * 60 * 60 * 1000;

/** Max product ids per seen request; the route rejects larger batches, and the client splits them. */
export const seenBatchMax = 500;
