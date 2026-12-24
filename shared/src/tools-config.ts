// review:unreviewed

import type { ChannelEntityType, EntityRole } from '../types.ts';
import type { ChannelSlot } from './placements.ts';

/** A role on a channel type, for a tool's `visibleTo`: a UI visibility condition, never data authorization. */
export type ChannelRole = `${ChannelEntityType}.${EntityRole}`;

/** Per-slot arrangement a channel stores: tool ids only, never labels, renderers, or secrets. */
export interface SlotToolsConfig {
  /** Tool ids in display sequence; registered tools not listed append at their default order. */
  order?: string[];
  /** Tool ids hidden on this channel (`locked` tools are immune). */
  hidden?: string[];
  /** Tab ids that open in a dialog over the tab on screen; only a tabs slot reads it. */
  dialogs?: string[];
}

/**
 * Per-slot tool arrangement stored on a channel row; missing slots fall back to ancestor channels and `arrangements`.
 * Unknown tool ids are dropped, and disallowed slot keys are rejected at the wire.
 */
export type ToolsConfig = Partial<Record<ChannelSlot, SlotToolsConfig>>;

/**
 * Merges channel arrangement layers (broadest first); narrower layers cannot unhide tools hidden by broader layers.
 * `order` puts the narrowest layer's ids first, followed by ids from broader layers it omits.
 * `dialogs` is a preference, not a restriction: the narrowest layer that stores a list replaces the broader ones.
 * @returns Undefined when no layer lists an id or stores a `dialogs` list.
 */
export function mergeSlotArrangements(...layers: (SlotToolsConfig | undefined)[]): SlotToolsConfig | undefined {
  const hidden = new Set(layers.flatMap((layer) => layer?.hidden ?? []));
  const order = new Set(layers.toReversed().flatMap((layer) => layer?.order ?? []));
  const dialogs = layers.findLast((layer) => layer?.dialogs)?.dialogs;
  if (!hidden.size && !order.size && !dialogs) return undefined;
  return { order: [...order], hidden: [...hidden], ...(dialogs && { dialogs }) };
}

/** Tab id and `$tool` route param of an LTI installation: its resource link, not `hidden`, decides if the tab shows. */
export const ltiTabId = (installationId: string) => `lti-${installationId}`;
