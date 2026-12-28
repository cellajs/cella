// review:unreviewed

import { hierarchy } from '../../config/config.default.ts';
import type { SeenTrackedProductType } from '../../types.ts';
import { appConfig } from '../config-builder/app-config.ts';

const seenTrackedTypes = new Set<string>(appConfig.seenTrackedProductTypes);

/** Whether seen marks and unseen counts track the product type. */
export const isSeenTracked = (type: string): type is SeenTrackedProductType => seenTrackedTypes.has(type);

/** Channel types that group unseen counts. */
export const seenGroupingChannelTypes = new Set(appConfig.seenTrackedProductTypes.flatMap((type) => hierarchy.getPossibleHomeChannels(type)));

/** How far back an entity counts as unseen; server and client must share it, or badges miscount with no error. */
export const seenWindowMs = appConfig.retention.activityDays * 24 * 60 * 60 * 1000;
