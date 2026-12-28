// review:unreviewed

import { hierarchy as appHierarchy } from '../../../config/hierarchy-config.ts';
import type { ChannelEntityType } from '../../../types.ts';
import type { EntityHierarchy } from '../../config-builder/entity-hierarchy.ts';

/** A hierarchy typed as the app's, to preserve the app's channel types and roles. */
export type AppHierarchy = typeof appHierarchy;

/**
 * The app's hierarchy, or one a test injects: the one place an injected hierarchy is narrowed.
 * Cast: an injected hierarchy is typed `EntityHierarchy`, whose channel types and roles are `string`.
 */
export const resolveHierarchy = (hierarchy: EntityHierarchy = appHierarchy): AppHierarchy => hierarchy as AppHierarchy;

/**
 * The channels whose bindings decide on an entity type, most specific first; the first is the primary channel.
 * `user` takes every channel: a membership row lies in any of them.
 */
export const decidingChannels = (hierarchy: AppHierarchy, entityType: string): ChannelEntityType[] => {
  // Parents are declared before their children: reversed, every channel comes before its ancestors.
  if (entityType === 'user') return hierarchy.channelTypes.toReversed();
  const ancestors = hierarchy.getOrderedAncestors(entityType);
  return hierarchy.isChannel(entityType) ? [entityType, ...ancestors] : [...ancestors];
};
