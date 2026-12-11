// review status:unreviewed

import { menuSections } from '../types.ts';

/** A member can hide their membership of a channel type unless its menu section sets `hideable: false`. */
export const isChannelHideable = (channelType: string) =>
  !menuSections.some((section) => section.entityType === channelType && section.hideable === false);
