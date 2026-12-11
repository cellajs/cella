// review status:unreviewed

import { hierarchy } from '../config/config.default.ts';
import type { ChannelEntityType } from '../types.ts';
import { appConfig } from './config-builder/app-config.ts';
import type { EntityHierarchy } from './config-builder/entity-hierarchy.ts';
import type { ChannelSlotOf, SlotArrangement, SlotOf } from './config-builder/types.ts';
import { resolveHierarchy } from './permissions/engine/resolve-hierarchy.ts';

/** A channel's settings page and tab bar: the only slots a channel row stores an arrangement for. */
export type ChannelSlot = ChannelSlotOf<ChannelEntityType>;

/** Every slot, the key space of `appConfig.arrangements`; the frontend maps each to a render context. */
export type Slot = SlotOf<ChannelEntityType>;

/**
 * The slots a row of `entityType` may store an arrangement for, validated at the wire: its own, then those of every
 * channel type below it.
 * @returns an empty list for a type that is no channel
 */
export const storableSlots = (entityType: string, entityHierarchy: EntityHierarchy = hierarchy): ChannelSlot[] => {
  const { hierarchy: resolved } = resolveHierarchy({ hierarchy: entityHierarchy });
  if (!resolved.isChannel(entityType)) return [];
  const channelTypes = [entityType, ...resolved.getOrderedDescendants(entityType).filter(resolved.isChannel)];
  return channelTypes.flatMap((type) => [`${type}.settings` as const, `${type}.tabs` as const]);
};

/** The app's arrangement of a slot, or undefined when it arranges none. */
export const slotArrangement = (slot: Slot): SlotArrangement | undefined => appConfig.arrangements[slot];
