// review status:unreviewed

import { appConfig } from '../config-builder/app-config.ts';

/** How far back an entity counts as unseen; server and client must share it, or badges miscount with no error. */
export const seenWindowMs = appConfig.retention.activityDays * 24 * 60 * 60 * 1000;

/** The most product ids one seen request carries: the route refuses more, and the client splits a longer batch. */
export const seenBatchMax = 500;
