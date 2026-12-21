// review:unreviewed

import { hierarchy as appHierarchy } from '../../../config/hierarchy-config.ts';
import type { ChannelEntityType, EntityRole } from '../../../types.ts';
import type { EntityHierarchy } from '../../config-builder/entity-hierarchy.ts';

/** A hierarchy as the permission engine reads it. */
export interface ResolvedHierarchy {
  /** Typed as the app's, so its outputs carry the app's channel types and roles. */
  hierarchy: typeof appHierarchy;
  channelEntityTypes: readonly ChannelEntityType[];
  /** Empty for a type that is no channel. */
  getRoles: (type: string) => readonly EntityRole[];
  /**
   * The channels whose bindings decide on an entity type, most specific first; the first is the primary channel.
   * `user` takes every channel: a membership row lies in any of them.
   */
  orderedChannels: (entityType: string) => ChannelEntityType[];
}

/** The app's hierarchy, or one a test injects: the one place an injected hierarchy is narrowed. */
export const resolveHierarchy = (hierarchy: EntityHierarchy = appHierarchy): ResolvedHierarchy => {
  // Cast: an injected hierarchy is typed `EntityHierarchy`, whose channel types and roles are `string`.
  const h = hierarchy as typeof appHierarchy;
  return {
    hierarchy: h,
    channelEntityTypes: h.channelTypes,
    getRoles: h.getRoles,
    orderedChannels: (entityType) => {
      // Parents are declared before their children: reversed, every channel comes before its ancestors.
      if (h.getKind(entityType) === 'user') return [...h.channelTypes].reverse();
      const ancestors = h.getOrderedAncestors(entityType);
      return h.isChannel(entityType) ? [entityType, ...ancestors] : [...ancestors];
    },
  };
};
