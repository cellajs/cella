// review status:unreviewed

import { hierarchy as appHierarchy } from '../../../config/hierarchy-config.ts';
import type { ChannelEntityType, EntityRole } from '../../../types.ts';
import { appConfig } from '../../config-builder/app-config.ts';
import type { EntityHierarchy } from '../../config-builder/entity-hierarchy.ts';
import type { ProductBinding } from '../../config-builder/types.ts';

/** Lets tests exercise the engine outside the app config. */
export interface HierarchyOverrides {
  hierarchy?: EntityHierarchy;
  /** The app's own when absent, none under an injected `hierarchy`: the app's bindings name the app's types. */
  productBindings?: readonly ProductBinding[];
}

/** What the permission engine reads, defaulting to the app singletons. */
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
  /** A bound row is refused by the engine and decided through its host row. */
  productBindings: readonly ProductBinding[];
}

/** The injected hierarchy, or the app's: the one place an injected hierarchy is narrowed. */
export const resolveHierarchy = (overrides?: HierarchyOverrides): ResolvedHierarchy => {
  // Cast: an injected hierarchy is typed `EntityHierarchy`, whose channel types and roles are `string`.
  const h = (overrides?.hierarchy ?? appHierarchy) as typeof appHierarchy;
  return {
    hierarchy: h,
    channelEntityTypes: overrides?.hierarchy ? h.channelTypes : appConfig.channelEntityTypes,
    getRoles: h.getRoles,
    orderedChannels: (entityType) => {
      // Parents are declared before their children: reversed, every channel comes before its ancestors.
      if (h.getKind(entityType) === 'user') return [...h.channelTypes].reverse();
      const ancestors = h.getOrderedAncestors(entityType);
      return h.isChannel(entityType) ? [entityType, ...ancestors] : [...ancestors];
    },
    productBindings: overrides?.productBindings ?? (overrides?.hierarchy ? [] : (appConfig.productBindings ?? [])),
  };
};
